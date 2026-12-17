import { Router, type NextFunction, type Request, type Response } from 'express';
import { all, get, run } from '../db.js';
import { ApiError, asBool, asFloat, asString, emitOrg, jsonParse, normalize, nowIso, onlyDigits, uid } from '../lib.js';
import { audit, requireAnyPerm, requireAuth, requirePerm } from '../auth.js';

const router = Router();
router.use(requireAuth);

/* ------------------------------- Categorias ------------------------------- */
router.get('/categories', (req: Request, res: Response) => {
  const items = all<any>(`SELECT cc.*, (SELECT COUNT(*) FROM conversations c WHERE c.category_id = cc.id AND c.org_id = cc.org_id) AS conversation_count
    FROM conversation_categories cc WHERE cc.org_id = ? ORDER BY cc.position, cc.name`, req.auth!.orgId);
  res.json({ items });
});

router.post('/categories', requirePerm('categories.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const name = asString(req.body?.name).trim().slice(0, 50);
    const color = /^#[0-9a-fA-F]{6}$/.test(asString(req.body?.color)) ? asString(req.body.color) : '#34d380';
    if (name.length < 2) throw new ApiError(400, 'Informe um nome de categoria com pelo menos 2 caracteres.');
    if (get('SELECT id FROM conversation_categories WHERE org_id = ? AND name = ? COLLATE NOCASE', auth.orgId, name)) throw new ApiError(409, 'Já existe uma categoria com este nome.');
    const max = get<any>('SELECT COALESCE(MAX(position), -1) m FROM conversation_categories WHERE org_id = ?', auth.orgId);
    const id = uid();
    run('INSERT INTO conversation_categories (id, org_id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, auth.orgId, name, color, (max?.m ?? -1) + 1, nowIso());
    audit(auth, 'category.create', 'conversation_category', id, { name });
    emitOrg(auth.orgId, 'categories_update', {});
    res.status(201).json({ category: get('SELECT * FROM conversation_categories WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.patch('/categories/:id', requirePerm('categories.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT * FROM conversation_categories WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Categoria não encontrada.');
    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 50) : row.name;
    const color = /^#[0-9a-fA-F]{6}$/.test(asString(req.body?.color)) ? asString(req.body.color) : row.color;
    const pos = 'position' in (req.body || {}) ? Math.max(0, Math.trunc(Number(req.body.position)) || 0) : row.position;
    if (name.length < 2) throw new ApiError(400, 'Nome de categoria inválido.');
    if (get('SELECT id FROM conversation_categories WHERE org_id = ? AND name = ? COLLATE NOCASE AND id != ?', auth.orgId, name, row.id)) throw new ApiError(409, 'Já existe uma categoria com este nome.');
    run('UPDATE conversation_categories SET name = ?, color = ?, position = ? WHERE id = ? AND org_id = ?', name, color, pos, row.id, auth.orgId);
    emitOrg(auth.orgId, 'categories_update', {});
    res.json({ category: get('SELECT * FROM conversation_categories WHERE id = ?', row.id) });
  } catch (e) { next(e); }
});

router.delete('/categories/:id', requirePerm('categories.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT * FROM conversation_categories WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Categoria não encontrada.');
    run('UPDATE conversations SET category_id = NULL, updated_at = ? WHERE category_id = ? AND org_id = ?', nowIso(), row.id, auth.orgId);
    run('DELETE FROM conversation_categories WHERE id = ? AND org_id = ?', row.id, auth.orgId);
    audit(auth, 'category.delete', 'conversation_category', row.id, { name: row.name });
    emitOrg(auth.orgId, 'categories_update', {});
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ------------------------------- Contatos ------------------------------- */
function contactSelect() {
  return `SELECT ct.*, u.name AS owner_name, i.name AS instance_name,
    (SELECT COUNT(*) FROM conversations c WHERE c.contact_id = ct.id AND c.org_id = ct.org_id) AS conversation_count,
    (SELECT c.id FROM conversations c WHERE c.contact_id = ct.id AND c.org_id = ct.org_id ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 1) AS last_conversation_id,
    (SELECT c.last_message_at FROM conversations c WHERE c.contact_id = ct.id AND c.org_id = ct.org_id ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 1) AS last_conversation_at,
    (SELECT o.status FROM opportunities o WHERE o.contact_id = ct.id AND o.org_id = ct.org_id ORDER BY o.updated_at DESC LIMIT 1) AS opportunity_status,
    (SELECT o.id FROM opportunities o WHERE o.contact_id = ct.id AND o.org_id = ct.org_id ORDER BY o.updated_at DESC LIMIT 1) AS opportunity_id
    FROM contacts ct LEFT JOIN users u ON u.id = ct.assigned_to LEFT JOIN whatsapp_instances i ON i.id = ct.wa_instance_id`;
}

function mapContact(row: any) {
  return { ...row, tags: jsonParse<string[]>(row.tags, []) };
}

router.get('/contacts', requirePerm('contacts.view'), (req: Request, res: Response) => {
  const auth = req.auth!;
  const q = asString(req.query.q).trim();
  const params: any[] = [auth.orgId];
  let extra = '';
  if (q) {
    extra = " AND (ct.name LIKE ? COLLATE NOCASE OR ct.phone LIKE ? OR ct.email LIKE ? COLLATE NOCASE OR ct.company LIKE ? COLLATE NOCASE OR ct.push_name LIKE ? COLLATE NOCASE OR ct.tags LIKE ? COLLATE NOCASE)";
    const like = `%${q}%`; params.push(like, like, like, like, like, like);
  }
  const rows = all<any>(`${contactSelect()} WHERE ct.org_id = ?${extra} ORDER BY COALESCE(ct.last_contact_at, ct.created_at) DESC LIMIT 300`, ...params).map(mapContact);
  const total = get<any>('SELECT COUNT(*) n FROM contacts WHERE org_id = ?', auth.orgId);
  res.json({ items: rows, total: total.n || 0 });
});

router.get('/contacts/:id', requirePerm('contacts.view'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>(`${contactSelect()} WHERE ct.id = ? AND ct.org_id = ?`, req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Contato não encontrado.');
    const conversations = all<any>(`SELECT c.id, c.status, c.mode, c.last_message_preview, c.last_message_at, c.created_at, i.name AS instance_name
      FROM conversations c LEFT JOIN whatsapp_instances i ON i.id = c.wa_instance_id WHERE c.contact_id = ? AND c.org_id = ? ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`, row.id, auth.orgId);
    const opportunities = all<any>(`SELECT o.*, s.name AS stage_name, u.name AS owner_name FROM opportunities o JOIN pipeline_stages s ON s.id = o.stage_id
      LEFT JOIN users u ON u.id = o.owner_id WHERE o.contact_id = ? AND o.org_id = ? ORDER BY o.created_at DESC`, row.id, auth.orgId);
    const notes = all<any>('SELECT n.*, u.name AS author_name FROM internal_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.contact_id = ? AND n.org_id = ? ORDER BY n.created_at DESC', row.id, auth.orgId);
    const operators = all<any>(`SELECT u.id, u.name FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.status = 'active' ORDER BY u.name`, auth.orgId);
    res.json({ contact: mapContact(row), conversations, opportunities, notes, operators });
  } catch (e) { next(e); }
});

function validateContactInput(b: any, partial = false) {
  const out: any = {};
  if (!partial || 'name' in b) out.name = asString(b.name).trim().slice(0, 120);
  if (!partial || 'phone' in b) { out.phone = onlyDigits(asString(b.phone)); if (out.phone.length < 8 || out.phone.length > 15) throw new ApiError(400, 'Informe um telefone válido com DDI e DDD (somente números).'); }
  if ('email' in b) { out.email = asString(b.email).trim().toLowerCase().slice(0, 160) || null; if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new ApiError(400, 'E-mail inválido.'); }
  if ('company' in b) out.company = asString(b.company).trim().slice(0, 120) || null;
  if ('cpf' in b) { const digits = onlyDigits(asString(b.cpf)); out.cpf = digits.length === 11 ? `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}` : null; }
  if ('process_number' in b) out.process_number = asString(b.process_number).trim().slice(0, 40) || null;
  if ('notes' in b) out.notes = asString(b.notes).trim().slice(0, 4000) || null;
  if ('assigned_to' in b) out.assigned_to = asString(b.assigned_to) || null;
  if ('tags' in b) {
    const tags = Array.isArray(b.tags) ? b.tags.map((t: any) => String(t).trim().slice(0, 40)).filter(Boolean) : [];
    out.tags = JSON.stringify([...new Set(tags)].slice(0, 20));
  }
  if (!partial && !out.name) out.name = out.phone;
  if (!partial && 'tags' in out === false) out.tags = '[]';
  return out;
}

router.post('/contacts', requirePerm('contacts.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const data = validateContactInput(req.body || {}, false);
    if ('assigned_to' in data && data.assigned_to) {
      const ok = get('SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = ?', auth.orgId, data.assigned_to, 'active');
      if (!ok) throw new ApiError(400, 'Responsável inválido.');
    }
    if (get('SELECT id FROM contacts WHERE org_id = ? AND phone = ?', auth.orgId, data.phone)) throw new ApiError(409, 'Já existe um contato com este telefone.');
    const id = uid(); const now = nowIso();
    run(`INSERT INTO contacts (id, org_id, phone, name, email, company, tags, notes, source, assigned_to, first_contact_at, last_contact_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, NULL, NULL, ?, ?)`,
    id, auth.orgId, data.phone, data.name || data.phone, data.email || null, data.company || null, data.tags || '[]', data.notes || null, data.assigned_to || null, now, now);
    // Cria oportunidade inicial no pipeline padrão, mantendo o Kanban alimentado com dados reais.
    const pipeline = get<any>('SELECT id FROM pipelines WHERE org_id = ? ORDER BY is_default DESC, created_at LIMIT 1', auth.orgId);
    const stage = pipeline ? get<any>('SELECT id FROM pipeline_stages WHERE pipeline_id = ? ORDER BY position LIMIT 1', pipeline.id) : null;
    if (pipeline && stage) run(`INSERT INTO opportunities (id, org_id, contact_id, pipeline_id, stage_id, title, value, status, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 'open', ?, ?, ?)`,
      uid(), auth.orgId, id, pipeline.id, stage.id, `Oportunidade — ${data.name || data.phone}`, data.assigned_to || null, now, now);
    audit(auth, 'contact.create', 'contact', id, { phone: data.phone });
    res.status(201).json({ contact: mapContact(get<any>(`${contactSelect()} WHERE ct.id = ? AND ct.org_id = ?`, id, auth.orgId)) });
  } catch (e) { next(e); }
});

router.patch('/contacts/:id', requirePerm('contacts.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT * FROM contacts WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Contato não encontrado.');
    const data = validateContactInput(req.body || {}, true);
    if ('assigned_to' in data && data.assigned_to) {
      const ok = get('SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = ?', auth.orgId, data.assigned_to, 'active');
      if (!ok) throw new ApiError(400, 'Responsável inválido.');
    }
    if (data.phone && data.phone !== row.phone && get('SELECT id FROM contacts WHERE org_id = ? AND phone = ? AND id != ?', auth.orgId, data.phone, row.id)) throw new ApiError(409, 'Já existe outro contato com este telefone.');
    const keys = Object.keys(data);
    if (!keys.length) throw new ApiError(400, 'Nenhuma alteração informada.');
    run(`UPDATE contacts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND org_id = ?`, ...keys.map((k) => data[k] ?? null), nowIso(), row.id, auth.orgId);
    if (data.name) run('UPDATE opportunities SET title = ?, updated_at = ? WHERE contact_id = ? AND org_id = ? AND title LIKE ?', `Oportunidade — ${data.name}`, nowIso(), row.id, auth.orgId, 'Oportunidade — %');
    emitOrg(auth.orgId, 'contact_update', { contact_id: row.id });
    res.json({ contact: mapContact(get<any>(`${contactSelect()} WHERE ct.id = ? AND ct.org_id = ?`, row.id, auth.orgId)) });
  } catch (e) { next(e); }
});

router.delete('/contacts/:id', requirePerm('contacts.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT id FROM contacts WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Contato não encontrado.');
    const conv = get<any>('SELECT COUNT(*) n FROM conversations WHERE contact_id = ? AND org_id = ?', row.id, auth.orgId);
    if (conv.n > 0) throw new ApiError(409, 'Este contato possui histórico de conversas e não pode ser excluído, para preservar o histórico.');
    run('DELETE FROM contacts WHERE id = ? AND org_id = ?', row.id, auth.orgId);
    audit(auth, 'contact.delete', 'contact', row.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/contacts/:id/notes', requirePerm('contacts.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const contact = get('SELECT id FROM contacts WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!contact) throw new ApiError(404, 'Contato não encontrado.');
    const content = asString(req.body?.content).trim();
    if (!content) throw new ApiError(400, 'Escreva a observação interna.');
    const id = uid();
    run('INSERT INTO internal_notes (id, org_id, contact_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, auth.orgId, contact.id, auth.user.id, content.slice(0, 3000), nowIso());
    res.status(201).json({ note: get<any>('SELECT n.*, u.name AS author_name FROM internal_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.id = ?', id) });
  } catch (e) { next(e); }
});

/* ------------------------------- Pipeline / Kanban ------------------------------- */
function ensurePipeline(orgId: string) {
  let pipeline = get<any>('SELECT * FROM pipelines WHERE org_id = ? ORDER BY is_default DESC, created_at LIMIT 1', orgId);
  if (!pipeline) {
    const id = uid(); const now = nowIso();
    run('INSERT INTO pipelines (id, org_id, name, is_default, created_at) VALUES (?, ?, ?, 1, ?)', id, orgId, 'Comercial', now);
    pipeline = get<any>('SELECT * FROM pipelines WHERE id = ?', id);
    const stages = [['Novo contato', '#64748b'], ['Primeiro atendimento', '#38bdf8'], ['Interessado', '#34d380'], ['Orçamento enviado', '#f59e0b'], ['Em negociação', '#a78bfa'], ['Fechado', '#22c55e'], ['Perdido', '#ef4444']];
    stages.forEach(([name, color], i) => run('INSERT INTO pipeline_stages (id, org_id, pipeline_id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', uid(), orgId, pipeline.id, name, color, i, now));
  }
  return pipeline;
}

router.get('/pipeline', requireAnyPerm('contacts.view', 'crm.manage'), (req: Request, res: Response) => {
  const auth = req.auth!;
  const pipeline = ensurePipeline(auth.orgId);
  const stages = all<any>('SELECT * FROM pipeline_stages WHERE pipeline_id = ? AND org_id = ? ORDER BY position, created_at', pipeline.id, auth.orgId);
  const opportunities = all<any>(`SELECT o.*, ct.name AS contact_name, ct.phone AS contact_phone, ct.avatar_url, ct.company,
      u.name AS owner_name, c.id AS last_conversation_id, c.last_message_at, c.last_message_preview, c.status AS conversation_status
    FROM opportunities o JOIN contacts ct ON ct.id = o.contact_id LEFT JOIN users u ON u.id = o.owner_id
    LEFT JOIN conversations c ON c.id = (SELECT c2.id FROM conversations c2 WHERE c2.contact_id = ct.id AND c2.org_id = ct.org_id ORDER BY COALESCE(c2.last_message_at, c2.created_at) DESC LIMIT 1)
    WHERE o.org_id = ? AND o.pipeline_id = ? ORDER BY o.updated_at DESC`, auth.orgId, pipeline.id);
  const operators = all<any>(`SELECT u.id, u.name FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.status = 'active' ORDER BY u.name`, auth.orgId);
  res.json({ pipeline, stages, opportunities, operators });
});

router.post('/opportunities', requirePerm('contacts.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const contact = get<any>('SELECT * FROM contacts WHERE id = ? AND org_id = ?', asString(req.body?.contact_id), auth.orgId);
    if (!contact) throw new ApiError(400, 'Selecione um contato válido.');
    const pipeline = ensurePipeline(auth.orgId);
    const stages = all<any>('SELECT * FROM pipeline_stages WHERE pipeline_id = ? AND org_id = ? ORDER BY position', pipeline.id, auth.orgId);
    const stage = req.body?.stage_id ? stages.find((s) => s.id === req.body.stage_id) : stages[0];
    if (!stage) throw new ApiError(400, 'Etapa do funil inválida.');
    const ownerId = asString(req.body?.owner_id) || null;
    if (ownerId && !get("SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = 'active'", auth.orgId, ownerId)) throw new ApiError(400, 'Responsável inválido.');
    const conversationId = asString(req.body?.conversation_id) || null;
    if (conversationId && !get('SELECT id FROM conversations WHERE id = ? AND org_id = ? AND contact_id = ?', conversationId, auth.orgId, contact.id)) throw new ApiError(400, 'Conversa inválida para este contato.');
    const id = uid(); const now = nowIso();
    const title = asString(req.body?.title).trim().slice(0, 160) || `Oportunidade — ${contact.name || contact.phone}`;
    const value = Math.max(0, asFloat(req.body?.value, 0));
    run(`INSERT INTO opportunities (id, org_id, contact_id, conversation_id, pipeline_id, stage_id, title, value, status, owner_id, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    id, auth.orgId, contact.id, conversationId, pipeline.id, stage.id, title, value, ownerId, asString(req.body?.notes).trim().slice(0, 2000) || null, now, now);
    emitOrg(auth.orgId, 'pipeline_update', {});
    res.status(201).json({ opportunity: get('SELECT * FROM opportunities WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.patch('/opportunities/:id', requirePerm('contacts.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const opp = get<any>('SELECT * FROM opportunities WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!opp) throw new ApiError(404, 'Oportunidade não encontrada.');
    const b = req.body || {};
    const sets: string[] = []; const params: any[] = [];
    let status = opp.status;
    if ('title' in b) { const title = asString(b.title).trim().slice(0, 160); if (!title) throw new ApiError(400, 'Título inválido.'); sets.push('title = ?'); params.push(title); }
    if ('value' in b) { const value = asFloat(b.value, 0); if (value < 0) throw new ApiError(400, 'Valor não pode ser negativo.'); sets.push('value = ?'); params.push(value); }
    if ('notes' in b) { sets.push('notes = ?'); params.push(asString(b.notes).slice(0, 2000) || null); }
    if ('owner_id' in b) {
      const ownerId = asString(b.owner_id) || null;
      if (ownerId && !get("SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = 'active'", auth.orgId, ownerId)) throw new ApiError(400, 'Responsável inválido.');
      sets.push('owner_id = ?'); params.push(ownerId);
    }
    if ('status' in b) {
      if (!['open', 'won', 'lost'].includes(b.status)) throw new ApiError(400, 'Status comercial inválido.');
      status = b.status;
    }
    if ('stage_id' in b) {
      const stage = get<any>('SELECT * FROM pipeline_stages WHERE id = ? AND org_id = ? AND pipeline_id = ?', asString(b.stage_id), auth.orgId, opp.pipeline_id);
      if (!stage) throw new ApiError(400, 'Etapa do funil inválida.');
      sets.push('stage_id = ?'); params.push(stage.id);
      if (!('status' in b)) {
        const n = normalize(stage.name);
        status = n.includes('fechado') || n.includes('ganho') ? 'won' : n.includes('perdido') ? 'lost' : 'open';
      }
    } else if ('status' in b) {
      const targetName = status === 'won' ? 'fechado' : status === 'lost' ? 'perdido' : null;
      if (targetName) {
        const stage = get<any>("SELECT id FROM pipeline_stages WHERE pipeline_id = ? AND org_id = ? AND lower(name) LIKE ? ORDER BY position DESC LIMIT 1", opp.pipeline_id, auth.orgId, `%${targetName}%`);
        if (stage) { sets.push('stage_id = ?'); params.push(stage.id); }
      }
    }
    if ('status' in b || 'stage_id' in b) { sets.push('status = ?'); params.push(status); }
    if (!sets.length) throw new ApiError(400, 'Nenhuma alteração informada.');
    params.push(nowIso(), opp.id, auth.orgId);
    run(`UPDATE opportunities SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND org_id = ?`, ...params);
    emitOrg(auth.orgId, 'pipeline_update', {});
    res.json({ opportunity: get('SELECT * FROM opportunities WHERE id = ?', opp.id) });
  } catch (e) { next(e); }
});

router.delete('/opportunities/:id', requirePerm('contacts.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const r = run('DELETE FROM opportunities WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!r.changes) throw new ApiError(404, 'Oportunidade não encontrada.');
    emitOrg(auth.orgId, 'pipeline_update', {});
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
