import { Router, type NextFunction, type Request, type Response } from 'express';
import { all, get, run } from '../db.js';
import { ApiError, asBool, asString, emitOrg, nowIso, uid } from '../lib.js';
import { audit, notify, requireAuth, requirePerm } from '../auth.js';
import { sendOutbound, emitConversationUpdate, MEDIA_TYPES, type MediaType } from '../outbound.js';
import { assignConversation, runAutomations } from '../automations.js';

const router = Router();
router.use(requireAuth);

const CONV_SELECT = `
  SELECT c.*, ct.name AS contact_name, ct.phone AS contact_phone, ct.push_name AS contact_push_name, ct.avatar_url AS contact_avatar,
    ct.company AS contact_company, ct.email AS contact_email, cat.name AS category_name, cat.color AS category_color,
    u.name AS assigned_name, i.name AS instance_name, i.phone_number AS instance_phone, i.status AS instance_status
  FROM conversations c
  JOIN contacts ct ON ct.id = c.contact_id
  LEFT JOIN conversation_categories cat ON cat.id = c.category_id
  LEFT JOIN users u ON u.id = c.assigned_to
  LEFT JOIN whatsapp_instances i ON i.id = c.wa_instance_id`;

function getConv(orgId: string, id: string) {
  return get<any>(`${CONV_SELECT} WHERE c.id = ? AND c.org_id = ?`, id, orgId);
}

function computeCounts(orgId: string, userId: string) {
  const row = get<any>(`SELECT COUNT(*) total,
    SUM(CASE WHEN unread_count > 0 THEN 1 ELSE 0 END) unread,
    SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) open,
    SUM(CASE WHEN status = 'waiting' THEN 1 ELSE 0 END) waiting,
    SUM(CASE WHEN mode = 'ai' AND status != 'closed' THEN 1 ELSE 0 END) ai,
    SUM(CASE WHEN assigned_to = ? THEN 1 ELSE 0 END) mine,
    SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) closed,
    SUM(CASE WHEN is_important = 1 THEN 1 ELSE 0 END) important
    FROM conversations WHERE org_id = ?`, userId, orgId);
  const custom: Record<string, number> = {};
  for (const r of all<any>('SELECT category_id, COUNT(*) n FROM conversations WHERE org_id = ? AND category_id IS NOT NULL GROUP BY category_id', orgId)) custom[r.category_id] = r.n;
  return {
    all: row.total || 0, unread: row.unread || 0, open: row.open || 0, waiting: row.waiting || 0, ai: row.ai || 0,
    mine: row.mine || 0, closed: row.closed || 0, important: row.important || 0, custom,
  };
}

router.get('/', requirePerm('conversations.view'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const filter = asString(req.query.filter, 'all');
    const categoryId = asString(req.query.category_id);
    const q = asString(req.query.q).trim();
    const where = ['c.org_id = ?']; const params: any[] = [auth.orgId];
    switch (filter) {
      case 'unread': where.push('c.unread_count > 0'); break;
      case 'open': where.push("c.status = 'open'"); break;
      case 'waiting': where.push("c.status = 'waiting'"); break;
      case 'ai': where.push("c.mode = 'ai' AND c.status != 'closed'"); break;
      case 'mine': where.push('c.assigned_to = ?'); params.push(auth.user.id); break;
      case 'closed': where.push("c.status = 'closed'"); break;
      case 'important': where.push('c.is_important = 1'); break;
      case 'category': where.push('c.category_id = ?'); params.push(categoryId); break;
      default: break;
    }
    if (q) {
      where.push('(ct.name LIKE ? COLLATE NOCASE OR ct.phone LIKE ? OR ct.push_name LIKE ? COLLATE NOCASE OR c.last_message_preview LIKE ? COLLATE NOCASE)');
      const like = `%${q}%`; params.push(like, like, like, like);
    }
    const items = all<any>(`${CONV_SELECT} WHERE ${where.join(' AND ')} ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 200`, ...params);
    const operators = all<any>(`SELECT u.id, u.name, u.username, m.role FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.status = 'active' ORDER BY u.name`, auth.orgId);
    const quickReplies = all<any>('SELECT id, shortcut, content FROM quick_replies WHERE org_id = ? ORDER BY shortcut', auth.orgId);
    res.json({ items, counts: computeCounts(auth.orgId, auth.user.id), operators, quick_replies: quickReplies });
  } catch (e) { next(e); }
});

router.get('/:id', requirePerm('conversations.view'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = getConv(auth.orgId, req.params.id);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    const contact = get<any>('SELECT * FROM contacts WHERE id = ? AND org_id = ?', conv.contact_id, auth.orgId);
    const messages = all<any>(`SELECT m.*, u.name AS sender_name,
        (SELECT content FROM messages rm WHERE rm.id = m.reply_to_id) AS reply_content,
        (SELECT type FROM messages rm WHERE rm.id = m.reply_to_id) AS reply_type,
        (SELECT direction FROM messages rm WHERE rm.id = m.reply_to_id) AS reply_direction
      FROM messages m LEFT JOIN users u ON u.id = m.sent_by_user
      WHERE m.conversation_id = ? AND m.org_id = ? ORDER BY m.created_at ASC, m.rowid ASC`, conv.id, auth.orgId);
    const notes = all<any>('SELECT n.*, u.name AS author_name FROM internal_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.conversation_id = ? AND n.org_id = ? ORDER BY n.created_at DESC', conv.id, auth.orgId);
    const assignments = all<any>(`SELECT a.*, ua.name AS assigned_name, ub.name AS assigned_by_name FROM conversation_assignments a
      LEFT JOIN users ua ON ua.id = a.assigned_to LEFT JOIN users ub ON ub.id = a.assigned_by WHERE a.conversation_id = ? AND a.org_id = ? ORDER BY a.created_at DESC LIMIT 50`, conv.id, auth.orgId);
    const labels = all<any>('SELECT id, label FROM conversation_labels WHERE conversation_id = ? AND org_id = ? ORDER BY created_at', conv.id, auth.orgId);
    res.json({ conversation: conv, contact, messages, notes, assignments, labels });
  } catch (e) { next(e); }
});

router.post('/:id/read', requirePerm('conversations.view'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get<any>('SELECT id, unread_count FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    if (conv.unread_count) {
      run('UPDATE conversations SET unread_count = 0 WHERE id = ? AND org_id = ?', conv.id, auth.orgId);
      emitConversationUpdate(auth.orgId, conv.id);
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/:id/messages', requirePerm('conversations.reply'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = getConv(auth.orgId, req.params.id);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    if (conv.status === 'closed') throw new ApiError(409, 'Esta conversa está finalizada. Reabra antes de responder.');
    const content = asString(req.body?.content).trim();
    let type = asString(req.body?.type, 'text') as 'text' | MediaType;
    const mediaUrl = asString(req.body?.media_url);
    if (type !== 'text' && !MEDIA_TYPES.includes(type)) throw new ApiError(400, 'Tipo de mídia inválido.');
    if (type === 'text' && !content) throw new ApiError(400, 'Escreva uma mensagem antes de enviar.');
    if (type === 'text' && content.length > 4096) throw new ApiError(400, 'A mensagem excede 4096 caracteres.');
    if (type !== 'text' && !mediaUrl) throw new ApiError(400, 'Arquivo de mídia ausente.');

    if (conv.mode === 'ai' || !conv.assigned_to) {
      assignConversation(auth.orgId, conv.id, auth.user.id, auth.user.id, conv.mode === 'ai' ? 'Operador respondeu durante atendimento da IA' : 'Operador assumiu ao responder');
      run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
        uid(), auth.orgId, conv.id, conv.mode === 'ai' ? `${auth.user.name} assumiu a conversa ao responder manualmente.` : `${auth.user.name} assumiu o atendimento ao responder.`, nowIso());
      emitConversationUpdate(auth.orgId, conv.id);
    }
    const message = await sendOutbound({
      orgId: auth.orgId, conversationId: conv.id, type, content, mediaUrl: mediaUrl || undefined,
      replyToId: asString(req.body?.reply_to_id) || null, sentByUserId: auth.user.id, sentByAi: false,
    });
    res.status(201).json({ message });
  } catch (e) { next(e); }
});

function canManageConversation(auth: any, conv: any): boolean {
  if (auth.isPlatformAdmin) return true;
  return !conv.assigned_to || conv.assigned_to === auth.user.id || auth.permissions.includes('settings.manage');
}

router.post('/:id/takeover', requirePerm('conversations.assign'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    if (conv.assigned_to && conv.assigned_to !== auth.user.id && !auth.isPlatformAdmin && !auth.permissions.includes('settings.manage')) {
      throw new ApiError(409, 'Esta conversa já está com outro operador. Use Transferir para reatribuí-la.');
    }
    assignConversation(auth.orgId, conv.id, auth.user.id, auth.user.id, 'Operador assumiu o atendimento');
    run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      uid(), auth.orgId, conv.id, `${auth.user.name} assumiu o atendimento.`, nowIso());
    audit(auth, 'conversation.takeover', 'conversation', conv.id);
    emitConversationUpdate(auth.orgId, conv.id);
    res.json({ ok: true, conversation: getConv(auth.orgId, conv.id) });
  } catch (e) { next(e); }
});

router.post('/:id/return-ai', requirePerm('conversations.assign'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    if (!canManageConversation(auth, conv)) throw new ApiError(409, 'Somente o operador responsável ou um administrador pode devolver esta conversa.');
    const now = nowIso();
    run("UPDATE conversations SET mode = 'ai', assigned_to = NULL, status = 'open', closed_at = NULL, updated_at = ? WHERE id = ? AND org_id = ?", now, conv.id, auth.orgId);
    run('UPDATE conversation_assignments SET ended_at = ? WHERE conversation_id = ? AND org_id = ? AND ended_at IS NULL', now, conv.id, auth.orgId);
    run('INSERT INTO conversation_assignments (id, org_id, conversation_id, assigned_to, assigned_by, reason, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?)',
      uid(), auth.orgId, conv.id, auth.user.id, 'Devolvido para a IA', now);
    run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      uid(), auth.orgId, conv.id, `${auth.user.name} devolveu a conversa para a IA.`, now);
    audit(auth, 'conversation.return_ai', 'conversation', conv.id);
    emitConversationUpdate(auth.orgId, conv.id);
    res.json({ ok: true, conversation: getConv(auth.orgId, conv.id) });
  } catch (e) { next(e); }
});

router.post('/:id/transfer', requirePerm('conversations.assign'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    if (!canManageConversation(auth, conv)) throw new ApiError(409, 'Somente o operador responsável ou um administrador pode transferir esta conversa.');
    const userId = asString(req.body?.user_id);
    const target = get<any>(`SELECT u.id, u.name FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.user_id = ? AND m.status = 'active'`, auth.orgId, userId);
    if (!target) throw new ApiError(400, 'Selecione um operador ativo da empresa.');
    const note = asString(req.body?.note).trim().slice(0, 500);
    assignConversation(auth.orgId, conv.id, target.id, auth.user.id, note || `Transferido por ${auth.user.name}`);
    run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      uid(), auth.orgId, conv.id, `${auth.user.name} transferiu a conversa para ${target.name}.${note ? ' Observação: ' + note : ''}`, nowIso());
    notify(auth.orgId, 'transferred', 'Atendimento transferido para você', `${auth.user.name} transferiu uma conversa para você.${note ? ' ' + note : ''}`, `/conversations?id=${conv.id}`, target.id);
    audit(auth, 'conversation.transfer', 'conversation', conv.id, { to: target.id });
    emitConversationUpdate(auth.orgId, conv.id);
    res.json({ ok: true, conversation: getConv(auth.orgId, conv.id) });
  } catch (e) { next(e); }
});

router.post('/:id/close', requirePerm('conversations.reply'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    if (conv.status === 'closed') throw new ApiError(409, 'Esta conversa já está finalizada.');
    const now = nowIso();
    const resolvedByAi = conv.mode === 'ai' ? 1 : 0;
    run("UPDATE conversations SET status = 'closed', closed_at = ?, resolved_by_ai = ?, unread_count = 0, updated_at = ? WHERE id = ? AND org_id = ?", now, resolvedByAi, now, conv.id, auth.orgId);
    run('UPDATE conversation_assignments SET ended_at = ? WHERE conversation_id = ? AND org_id = ? AND ended_at IS NULL', now, conv.id, auth.orgId);
    run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      uid(), auth.orgId, conv.id, `${auth.user.name} finalizou a conversa.`, now);
    await runAutomations(auth.orgId, 'conversation_closed', conv.id, '').catch((e) => console.error('[automations]', e?.message || e));
    audit(auth, 'conversation.close', 'conversation', conv.id, { resolved_by_ai: Boolean(resolvedByAi) });
    emitConversationUpdate(auth.orgId, conv.id);
    res.json({ ok: true, conversation: getConv(auth.orgId, conv.id) });
  } catch (e) { next(e); }
});

router.post('/:id/reopen', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    if (conv.status !== 'closed') throw new ApiError(409, 'Esta conversa não está finalizada.');
    const now = nowIso();
    const status = conv.mode === 'human' && !conv.assigned_to ? 'waiting' : 'open';
    run("UPDATE conversations SET status = ?, closed_at = NULL, resolved_by_ai = 0, updated_at = ? WHERE id = ? AND org_id = ?", status, now, conv.id, auth.orgId);
    run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      uid(), auth.orgId, conv.id, `${auth.user.name} reabriu a conversa.`, now);
    audit(auth, 'conversation.reopen', 'conversation', conv.id);
    emitConversationUpdate(auth.orgId, conv.id);
    res.json({ ok: true, conversation: getConv(auth.orgId, conv.id) });
  } catch (e) { next(e); }
});

router.patch('/:id', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    const sets: string[] = []; const params: any[] = [];
    if ('category_id' in (req.body || {})) {
      const catId = req.body.category_id || null;
      if (catId) {
        const cat = get('SELECT id FROM conversation_categories WHERE id = ? AND org_id = ?', catId, auth.orgId);
        if (!cat) throw new ApiError(400, 'Categoria inválida.');
      }
      sets.push('category_id = ?'); params.push(catId);
    }
    if ('is_important' in (req.body || {})) { sets.push('is_important = ?'); params.push(asBool(req.body.is_important) ? 1 : 0); }
    if (!sets.length) throw new ApiError(400, 'Nenhuma alteração informada.');
    params.push(nowIso(), conv.id, auth.orgId);
    run(`UPDATE conversations SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND org_id = ?`, ...params);
    emitConversationUpdate(auth.orgId, conv.id);
    res.json({ ok: true, conversation: getConv(auth.orgId, conv.id) });
  } catch (e) { next(e); }
});

router.post('/:id/labels', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get('SELECT id FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    const label = asString(req.body?.label).trim().slice(0, 40);
    if (!label) throw new ApiError(400, 'Informe o nome da etiqueta.');
    run('INSERT OR IGNORE INTO conversation_labels (id, org_id, conversation_id, label, created_at) VALUES (?, ?, ?, ?, ?)', uid(), auth.orgId, req.params.id, label, nowIso());
    emitConversationUpdate(auth.orgId, req.params.id);
    res.status(201).json({ labels: all<any>('SELECT id, label FROM conversation_labels WHERE conversation_id = ? AND org_id = ? ORDER BY created_at', req.params.id, auth.orgId) });
  } catch (e) { next(e); }
});

router.delete('/:id/labels/:label', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    run('DELETE FROM conversation_labels WHERE conversation_id = ? AND org_id = ? AND label = ?', req.params.id, auth.orgId, decodeURIComponent(req.params.label));
    emitConversationUpdate(auth.orgId, req.params.id);
    res.json({ labels: all<any>('SELECT id, label FROM conversation_labels WHERE conversation_id = ? AND org_id = ? ORDER BY created_at', req.params.id, auth.orgId) });
  } catch (e) { next(e); }
});

router.post('/:id/notes', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const conv = get('SELECT id FROM conversations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
    const content = asString(req.body?.content).trim();
    if (!content) throw new ApiError(400, 'Escreva a observação interna.');
    const id = uid();
    run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, auth.orgId, req.params.id, auth.user.id, content.slice(0, 3000), nowIso());
    res.status(201).json({ note: get<any>('SELECT n.*, u.name AS author_name FROM internal_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.id = ?', id) });
  } catch (e) { next(e); }
});

export default router;
