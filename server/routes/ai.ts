import { Router, type NextFunction, type Request, type Response } from 'express';
import { all, get, run } from '../db.js';
import { ApiError, asFloat, asInt, asString, encryptSecret, jsonParse, nowIso, uid } from '../lib.js';
import { audit, notify, requireAnyPerm, requireAuth, requirePerm } from '../auth.js';
import { callNvidia, generateReply, getAgent, safeAgent } from '../ai.js';

const router = Router();
router.use(requireAuth);

/* ------------------------------- Agente NVIDIA ------------------------------- */
router.get('/agent', requireAnyPerm('ai.manage', 'ai.train'), (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ agent: safeAgent(getAgent(req.auth!.orgId)) }); } catch (e) { next(e); }
});

router.put('/agent', requirePerm('ai.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const current = getAgent(auth.orgId);
    const b = req.body || {};
    const baseUrl = typeof b.base_url === 'string' && b.base_url.trim() ? b.base_url.trim().replace(/\/$/, '') : current.base_url;
    if (!/^https?:\/\//i.test(baseUrl)) throw new ApiError(400, 'A URL base da API deve começar com http:// ou https://.');
    try { new URL(baseUrl); } catch { throw new ApiError(400, 'URL base inválida.'); }
    const model = typeof b.model === 'string' && b.model.trim() ? b.model.trim().slice(0, 120) : current.model;
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : current.name;
    const temperature = Math.min(2, Math.max(0, asFloat(b.temperature, current.temperature)));
    const maxTokens = Math.min(4096, Math.max(64, asInt(b.max_tokens, current.max_tokens)));
    const systemPrompt = typeof b.system_prompt === 'string' ? b.system_prompt.slice(0, 6000) : current.system_prompt;
    const isActive = 'is_active' in b ? (b.is_active ? 1 : 0) : current.is_active;
    const autoReply = 'auto_reply_enabled' in b ? (b.auto_reply_enabled ? 1 : 0) : current.auto_reply_enabled;
    const keywords = Array.isArray(b.handoff_keywords) ? b.handoff_keywords.map((k: any) => String(k).trim()).filter(Boolean).slice(0, 40)
      : typeof b.handoff_keywords === 'string' ? b.handoff_keywords.split(',').map((k: string) => k.trim()).filter(Boolean).slice(0, 40)
      : jsonParse<string[]>(current.handoff_keywords, []);
    // A chave nunca é devolvida pela API; só é substituída quando o formulário envia um novo valor.
    let finalEnc = current.api_key_enc;
    if (b.clear_api_key === true) finalEnc = null;
    else if (typeof b.api_key === 'string' && b.api_key.trim()) finalEnc = encryptSecret(b.api_key.trim());
    run(`UPDATE ai_agents SET name = ?, base_url = ?, model = ?, api_key_enc = ?, temperature = ?, max_tokens = ?, system_prompt = ?, is_active = ?, auto_reply_enabled = ?, handoff_keywords = ?, updated_at = ? WHERE id = ?`,
      name, baseUrl, model, finalEnc, temperature, maxTokens, systemPrompt, isActive, autoReply, JSON.stringify(keywords), nowIso(), current.id);
    audit(auth, 'ai.agent.update', 'ai_agent', current.id, { model, base_url: baseUrl, key_changed: finalEnc !== current.api_key_enc });
    notify(auth.orgId, 'system', 'Configuração de IA atualizada', `${auth.user.name} alterou a configuração do agente de IA.`, '/ia', null);
    res.json({ agent: safeAgent(getAgent(auth.orgId)) });
  } catch (e) { next(e); }
});

router.post('/agent/test', requirePerm('ai.manage'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const agent = getAgent(auth.orgId);
    const started = Date.now();
    const sample = await callNvidia(agent, [
      { role: 'system', content: 'Você é um teste de conexão. Responda em português, em no máximo 12 palavras.' },
      { role: 'user', content: 'Responda apenas: conexão com a NVIDIA confirmada.' },
    ], 200);
    const latency = Date.now() - started;
    audit(auth, 'ai.agent.test', 'ai_agent', agent.id, { ok: true, latency_ms: latency });
    res.json({ ok: true, latency_ms: latency, model: agent.model, sample: sample.trim().slice(0, 300) });
  } catch (e) { next(e); }
});

/* ------------------------------- Instruções de comportamento ------------------------------- */
router.get('/instructions', requireAnyPerm('ai.manage', 'ai.train'), (req: Request, res: Response) => {
  const items = all<any>('SELECT * FROM ai_instructions WHERE org_id = ? ORDER BY created_at DESC', req.auth!.orgId);
  res.json({ items });
});

router.post('/instructions', requirePerm('ai.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const title = asString(req.body?.title).trim();
    const content = asString(req.body?.content).trim();
    if (!title || !content) throw new ApiError(400, 'Informe título e conteúdo da instrução.');
    const id = uid(); const now = nowIso();
    run('INSERT INTO ai_instructions (id, org_id, title, content, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, auth.orgId, title.slice(0, 120), content.slice(0, 4000), req.body?.active === false ? 0 : 1, auth.user.id, now, now);
    audit(auth, 'ai.instruction.create', 'ai_instruction', id, { title });
    res.status(201).json({ instruction: get('SELECT * FROM ai_instructions WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.patch('/instructions/:id', requirePerm('ai.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT * FROM ai_instructions WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Instrução não encontrada.');
    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 120) : row.title;
    const content = typeof req.body?.content === 'string' && req.body.content.trim() ? req.body.content.trim().slice(0, 4000) : row.content;
    const active = 'active' in (req.body || {}) ? (req.body.active ? 1 : 0) : row.active;
    run('UPDATE ai_instructions SET title = ?, content = ?, active = ?, updated_at = ? WHERE id = ? AND org_id = ?', title, content, active, nowIso(), row.id, auth.orgId);
    res.json({ instruction: get('SELECT * FROM ai_instructions WHERE id = ?', row.id) });
  } catch (e) { next(e); }
});

router.delete('/instructions/:id', requirePerm('ai.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const r = run('DELETE FROM ai_instructions WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!r.changes) throw new ApiError(404, 'Instrução não encontrada.');
    audit(auth, 'ai.instruction.delete', 'ai_instruction', req.params.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ------------------------------- Base de conhecimento ------------------------------- */
router.get('/knowledge', requireAnyPerm('ai.manage', 'ai.train'), (req: Request, res: Response) => {
  const status = asString(req.query.status);
  const params: any[] = [req.auth!.orgId];
  let where = 'k.org_id = ?';
  if (['pending', 'approved', 'rejected'].includes(status)) { where += ' AND k.status = ?'; params.push(status); }
  const items = all<any>(`SELECT k.*, cu.name AS created_by_name, au.name AS approved_by_name
    FROM ai_knowledge k LEFT JOIN users cu ON cu.id = k.created_by LEFT JOIN users au ON au.id = k.approved_by
    WHERE ${where} ORDER BY CASE k.status WHEN 'pending' THEN 0 ELSE 1 END, k.updated_at DESC`, ...params)
    .map((k) => ({ ...k, tags: jsonParse<string[]>(k.tags, []) }));
  const counts = get<any>(`SELECT SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) pending, SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) approved,
    SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) rejected, COUNT(*) total FROM ai_knowledge WHERE org_id = ?`, req.auth!.orgId);
  res.json({ items, counts: { pending: counts.pending || 0, approved: counts.approved || 0, rejected: counts.rejected || 0, total: counts.total || 0 } });
});

function createKnowledge(auth: any, input: { title: string; content: string; category?: string | null; tags?: string[]; source?: string | null }, approve: boolean, note?: string): string {
  const id = uid(); const now = nowIso();
  const status = approve ? 'approved' : 'pending';
  run(`INSERT INTO ai_knowledge (id, org_id, title, category, content, source, tags, status, created_by, approved_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  id, auth.orgId, input.title.slice(0, 180), (input.category || '').slice(0, 80) || null, input.content.slice(0, 20000), (input.source || 'manual').slice(0, 120), JSON.stringify((input.tags || []).slice(0, 20)), status, auth.user.id, approve ? auth.user.id : null, now, now);
  run('INSERT INTO ai_approvals (id, org_id, knowledge_id, requested_by, reviewed_by, status, review_note, created_at, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    uid(), auth.orgId, id, auth.user.id, approve ? auth.user.id : null, approve ? 'approved' : 'pending', note || null, now, approve ? now : null);
  return id;
}

router.post('/knowledge', requirePerm('ai.train'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const title = asString(req.body?.title).trim();
    const content = asString(req.body?.content).trim();
    if (title.length < 2 || content.length < 2) throw new ApiError(400, 'Informe um título e um conteúdo para o conhecimento.');
    if (/^#+\s/m.test(content) && content.length > 500) { /* markdown é permitido */ }
    const canApprove = auth.isPlatformAdmin || auth.permissions.includes('ai.manage');
    const approve = Boolean(req.body?.approve) && canApprove;
    const tags = Array.isArray(req.body?.tags) ? req.body.tags.map((t: any) => String(t).trim()).filter(Boolean) : [];
    const id = createKnowledge(auth, { title, content, category: asString(req.body?.category) || null, tags, source: 'manual' }, approve);
    audit(auth, 'ai.knowledge.create', 'ai_knowledge', id, { title, approved: approve });
    if (!approve) notify(auth.orgId, 'approval', 'Novo conhecimento aguarda aprovação', `"${title}" foi enviado para revisão.`, '/ia');
    res.status(201).json({ knowledge: get('SELECT * FROM ai_knowledge WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.post('/knowledge/import', requirePerm('ai.train'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const filename = asString(req.body?.filename, 'documento.txt').slice(0, 120);
    const text = asString(req.body?.text).replace(/\r\n/g, '\n').trim();
    if (text.length < 20) throw new ApiError(400, 'O documento está vazio ou tem texto insuficiente.');
    if (text.length > 300000) throw new ApiError(400, 'Documento muito grande. Limite de 300.000 caracteres por importação.');
    const existing = get<any>('SELECT id FROM ai_knowledge WHERE org_id = ? AND source = ?', auth.orgId, `arquivo:${filename}`);
    if (existing) throw new ApiError(409, 'Este arquivo já foi importado. Exclua os conhecimentos anteriores antes de importar novamente.');
    const rawChunks = text.split(/\n{2,}/).map((c) => c.trim()).filter(Boolean);
    const chunks: string[] = []; let current = '';
    for (const part of rawChunks) {
      if ((current + '\n\n' + part).length > 1800 && current) { chunks.push(current); current = part; }
      else current = current ? current + '\n\n' + part : part;
      while (current.length > 1800) { chunks.push(current.slice(0, 1800)); current = current.slice(1800); }
    }
    if (current) chunks.push(current);
    const limited = chunks.slice(0, 30);
    const ids: string[] = [];
    const baseTitle = filename.replace(/\.[a-z0-9]+$/i, '').slice(0, 150) || 'Documento';
    limited.forEach((chunk, i) => {
      const title = `${baseTitle} — parte ${i + 1}`;
      ids.push(createKnowledge(auth, { title, content: chunk, category: 'Documento importado', tags: [baseTitle], source: `arquivo:${filename}` }, false));
    });
    audit(auth, 'ai.knowledge.import', 'ai_knowledge', undefined, { filename, chunks: ids.length });
    notify(auth.orgId, 'approval', 'Documento importado aguarda aprovação', `${filename}: ${ids.length} trecho(s) criados como conhecimento pendente.`, '/ia');
    res.status(201).json({ created: ids.length, total_chunks: chunks.length, pending: true });
  } catch (e) { next(e); }
});

router.patch('/knowledge/:id', requirePerm('ai.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT * FROM ai_knowledge WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Conhecimento não encontrado.');
    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 180) : row.title;
    const content = typeof req.body?.content === 'string' && req.body.content.trim() ? req.body.content.trim().slice(0, 20000) : row.content;
    const category = 'category' in (req.body || {}) ? asString(req.body.category).slice(0, 80) || null : row.category;
    const tags = Array.isArray(req.body?.tags) ? JSON.stringify(req.body.tags.map((t: any) => String(t).trim()).filter(Boolean).slice(0, 20)) : row.tags;
    run('UPDATE ai_knowledge SET title = ?, content = ?, category = ?, tags = ?, updated_at = ? WHERE id = ? AND org_id = ?', title, content, category, tags, nowIso(), row.id, auth.orgId);
    res.json({ knowledge: get('SELECT * FROM ai_knowledge WHERE id = ?', row.id) });
  } catch (e) { next(e); }
});

router.post('/knowledge/:id/approval', requirePerm('ai.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT * FROM ai_knowledge WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Conhecimento não encontrado.');
    const decision = asString(req.body?.decision);
    if (!['approve', 'reject'].includes(decision)) throw new ApiError(400, 'Decisão inválida.');
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const note = asString(req.body?.note).slice(0, 1000) || null;
    const now = nowIso();
    const canEdit = typeof req.body?.content === 'string' && req.body.content.trim();
    run('UPDATE ai_knowledge SET status = ?, content = ?, title = ?, approved_by = ?, updated_at = ? WHERE id = ? AND org_id = ?',
      status, canEdit ? req.body.content.trim().slice(0, 20000) : row.content,
      typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 180) : row.title,
      auth.user.id, now, row.id, auth.orgId);
    const approval = get<any>('SELECT id FROM ai_approvals WHERE knowledge_id = ? ORDER BY created_at DESC LIMIT 1', row.id);
    if (approval) run('UPDATE ai_approvals SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = ? WHERE id = ?', status, auth.user.id, note, now, approval.id);
    else run('INSERT INTO ai_approvals (id, org_id, knowledge_id, requested_by, reviewed_by, status, review_note, created_at, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', uid(), auth.orgId, row.id, row.created_by, auth.user.id, status, note, now, now);
    audit(auth, `ai.knowledge.${decision}`, 'ai_knowledge', row.id, { title: row.title, note });
    res.json({ knowledge: get('SELECT * FROM ai_knowledge WHERE id = ?', row.id) });
  } catch (e) { next(e); }
});

router.delete('/knowledge/:id', requirePerm('ai.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const r = run('DELETE FROM ai_knowledge WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!r.changes) throw new ApiError(404, 'Conhecimento não encontrado.');
    audit(auth, 'ai.knowledge.delete', 'ai_knowledge', req.params.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ------------------------------- Simulador de treinamento ------------------------------- */
router.get('/training/sessions', requirePerm('ai.train'), (req: Request, res: Response) => {
  const items = all<any>(`SELECT s.*, (SELECT COUNT(*) FROM ai_training_examples e WHERE e.session_id = s.id) AS message_count
    FROM ai_training_sessions s WHERE s.org_id = ? ORDER BY s.updated_at DESC LIMIT 60`, req.auth!.orgId);
  res.json({ items });
});

router.post('/training/sessions', requirePerm('ai.train'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const title = asString(req.body?.title).trim().slice(0, 120) || `Simulação ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`;
    const id = uid(); const now = nowIso();
    run('INSERT INTO ai_training_sessions (id, org_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, auth.orgId, auth.user.id, title, now, now);
    res.status(201).json({ session: get('SELECT * FROM ai_training_sessions WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.get('/training/sessions/:id', requirePerm('ai.train'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const session = get<any>('SELECT * FROM ai_training_sessions WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!session) throw new ApiError(404, 'Sessão de treinamento não encontrada.');
    const messages = all<any>('SELECT * FROM ai_training_examples WHERE session_id = ? AND org_id = ? ORDER BY created_at ASC, rowid ASC', session.id, auth.orgId)
      .map((m) => ({ ...m, meta: jsonParse(m.meta, {}) }));
    res.json({ session, messages });
  } catch (e) { next(e); }
});

router.delete('/training/sessions/:id', requirePerm('ai.train'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const r = run('DELETE FROM ai_training_sessions WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!r.changes) throw new ApiError(404, 'Sessão não encontrada.');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/training/sessions/:id/messages', requirePerm('ai.train'), async (req: Request, res: Response, next: NextFunction) => {
  let insertedId: string | null = null;
  try {
    const auth = req.auth!;
    const session = get<any>('SELECT * FROM ai_training_sessions WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!session) throw new ApiError(404, 'Sessão de treinamento não encontrada.');
    const content = asString(req.body?.content).trim();
    if (!content) throw new ApiError(400, 'Digite a mensagem do cliente para simular o atendimento.');
    if (content.length > 4000) throw new ApiError(400, 'Mensagem muito longa.');
    const now = nowIso();
    insertedId = uid();
    run('INSERT INTO ai_training_examples (id, org_id, session_id, role, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      insertedId, auth.orgId, session.id, 'user', content, '{}', now);
    const rows = all<any>('SELECT role, content FROM ai_training_examples WHERE session_id = ? AND org_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 40', session.id, auth.orgId);
    const history = rows.map((r) => ({ role: r.role === 'assistant' ? 'assistant' as const : 'user' as const, content: r.content }));
    let result;
    try {
      result = await generateReply(auth.orgId, history, 'training');
    } catch (e) {
      if (insertedId) run('DELETE FROM ai_training_examples WHERE id = ?', insertedId);
      throw e;
    }
    const assistantId = uid();
    const meta = JSON.stringify({ handoff: result.handoff, handoff_reason: result.handoff_reason, intent: result.intent, summary: result.summary, knowledge_used: result.knowledgeUsed, model: result.model, simulated: true });
    run('INSERT INTO ai_training_examples (id, org_id, session_id, role, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      assistantId, auth.orgId, session.id, 'assistant', result.reply || (result.handoff ? '[Encaminhado para atendimento humano]' : ''), meta, nowIso());
    run('UPDATE ai_training_sessions SET updated_at = ? WHERE id = ?', nowIso(), session.id);
    audit(auth, 'ai.training.simulate', 'ai_training_session', session.id, { handoff: result.handoff, simulated: true });
    const userMsg = get<any>('SELECT * FROM ai_training_examples WHERE id = ?', insertedId);
    const assistantMsg = { ...get<any>('SELECT * FROM ai_training_examples WHERE id = ?', assistantId), meta };
    res.status(201).json({ user_message: userMsg, assistant_message: assistantMsg, result });
  } catch (e) { next(e); }
});

export default router;
