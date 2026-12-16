import { Router, type NextFunction, type Request, type Response } from 'express';
import { all, get, run } from '../db.js';
import { ApiError, asString, emitOrg, jsonParse, nowIso, uid } from '../lib.js';
import { audit, requireAuth, requirePerm } from '../auth.js';
import { ACTION_LABELS, TRIGGER_LABELS } from '../automations.js';

const router = Router();
router.use(requireAuth);

function validateAutomation(orgId: string, body: any) {
  const name = asString(body?.name).trim().slice(0, 120);
  const trigger = asString(body?.trigger_type);
  if (name.length < 2) throw new ApiError(400, 'Informe um nome para a automação.');
  if (!TRIGGER_LABELS[trigger]) throw new ApiError(400, 'Gatilho inválido.');
  const rawCond = body?.conditions || {};
  const keywords: string[] = Array.isArray(rawCond.keywords) ? rawCond.keywords.map((k: any) => String(k).trim()).filter(Boolean).slice(0, 30) : [];
  if (trigger === 'keyword' && keywords.length === 0) throw new ApiError(400, 'Para o gatilho de palavra-chave, informe ao menos uma palavra ou frase.');
  const conditions: any = { keywords, keyword_mode: rawCond.keyword_mode === 'all' ? 'all' : 'any' };
  if (rawCond.category_id) {
    if (!get('SELECT id FROM conversation_categories WHERE id = ? AND org_id = ?', rawCond.category_id, orgId)) throw new ApiError(400, 'Categoria da condição inválida.');
    conditions.category_id = rawCond.category_id;
  }
  if (rawCond.mode && ['ai', 'human'].includes(rawCond.mode)) conditions.mode = rawCond.mode;
  if (!Array.isArray(body?.actions) || body.actions.length === 0) throw new ApiError(400, 'Adicione ao menos uma ação.');
  if (body.actions.length > 8) throw new ApiError(400, 'Limite de 8 ações por automação.');
  const actions = body.actions.map((a: any) => {
    const type = asString(a?.type);
    if (!ACTION_LABELS[type]) throw new ApiError(400, 'Tipo de ação inválido.');
    const p = a?.params && typeof a.params === 'object' ? a.params : {};
    const params: any = {};
    if (type === 'set_category') {
      if (!p.category_id || !get('SELECT id FROM conversation_categories WHERE id = ? AND org_id = ?', p.category_id, orgId)) throw new ApiError(400, 'Selecione uma categoria válida para a ação.');
      params.category_id = p.category_id;
    } else if (type === 'assign') {
      if (!p.user_id || !get("SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = 'active'", orgId, p.user_id)) throw new ApiError(400, 'Selecione um operador válido para a ação.');
      params.user_id = p.user_id;
    } else if (type === 'add_label') {
      params.label = asString(p.label).trim().slice(0, 40); if (!params.label) throw new ApiError(400, 'Informe a etiqueta.');
    } else if (type === 'add_tag') {
      params.tag = asString(p.tag).trim().slice(0, 40); if (!params.tag) throw new ApiError(400, 'Informe a tag.');
    } else if (type === 'set_status') {
      if (!['open', 'waiting', 'closed'].includes(p.status)) throw new ApiError(400, 'Status inválido na ação.');
      params.status = p.status;
    } else if (type === 'follow_up') {
      const minutes = Math.trunc(Number(p.minutes));
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10080) throw new ApiError(400, 'O acompanhamento deve ter entre 1 minuto e 7 dias (10080 minutos).');
      const message = asString(p.message).trim().slice(0, 2000);
      if (!message) throw new ApiError(400, 'Informe a mensagem de acompanhamento.');
      params.minutes = minutes; params.message = message;
    } else if (type === 'notify') {
      params.message = asString(p.message).trim().slice(0, 500);
      params.user_id = p.user_id || null;
      if (params.user_id && !get("SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = 'active'", orgId, params.user_id)) params.user_id = null;
    }
    return { type, params };
  });
  return { name, description: asString(body?.description).trim().slice(0, 500) || null, trigger, conditions, actions, is_active: body?.is_active === false ? 0 : 1 };
}

router.get('/', requirePerm('automations.manage'), (req: Request, res: Response) => {
  const auth = req.auth!;
  const items = all<any>('SELECT * FROM automations WHERE org_id = ? ORDER BY created_at DESC', auth.orgId).map((a) => ({
    ...a, is_active: Boolean(a.is_active), conditions: jsonParse(a.conditions, {}), actions: jsonParse(a.actions, []),
  }));
  const executions = all<any>(`SELECT e.*, a.name AS automation_name, ct.name AS contact_name, ct.phone AS contact_phone, e.conversation_id
    FROM automation_executions e LEFT JOIN automations a ON a.id = e.automation_id LEFT JOIN conversations c ON c.id = e.conversation_id
    LEFT JOIN contacts ct ON ct.id = c.contact_id WHERE e.org_id = ? ORDER BY e.created_at DESC LIMIT 60`, auth.orgId)
    .map((e) => ({ ...e, detail: jsonParse(e.detail, {}) }));
  res.json({
    items, executions, triggers: TRIGGER_LABELS, actions: ACTION_LABELS,
    categories: all<any>('SELECT id, name, color FROM conversation_categories WHERE org_id = ? ORDER BY position, name', auth.orgId),
    operators: all<any>(`SELECT u.id, u.name FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.status = 'active' ORDER BY u.name`, auth.orgId),
  });
});

router.post('/', requirePerm('automations.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const data = validateAutomation(auth.orgId, req.body || {});
    const id = uid(); const now = nowIso();
    run(`INSERT INTO automations (id, org_id, name, description, trigger_type, conditions, actions, is_active, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, auth.orgId, data.name, data.description, data.trigger, JSON.stringify(data.conditions), JSON.stringify(data.actions), data.is_active, auth.user.id, now, now);
    audit(auth, 'automation.create', 'automation', id, { name: data.name, trigger: data.trigger });
    emitOrg(auth.orgId, 'automations_update', {});
    res.status(201).json({ automation: get('SELECT * FROM automations WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.patch('/:id', requirePerm('automations.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT * FROM automations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Automação não encontrada.');
    if (Object.keys(req.body || {}).length === 1 && 'is_active' in (req.body || {})) {
      run('UPDATE automations SET is_active = ?, updated_at = ? WHERE id = ? AND org_id = ?', req.body.is_active ? 1 : 0, nowIso(), row.id, auth.orgId);
      res.json({ automation: get('SELECT * FROM automations WHERE id = ?', row.id) });
      return;
    }
    const merged = {
      name: req.body?.name ?? row.name, description: req.body?.description ?? row.description, trigger_type: req.body?.trigger_type ?? row.trigger_type,
      conditions: req.body?.conditions ?? jsonParse(row.conditions, {}), actions: req.body?.actions ?? jsonParse(row.actions, []),
      is_active: 'is_active' in (req.body || {}) ? req.body.is_active : Boolean(row.is_active),
    };
    const data = validateAutomation(auth.orgId, merged);
    run('UPDATE automations SET name = ?, description = ?, trigger_type = ?, conditions = ?, actions = ?, is_active = ?, updated_at = ? WHERE id = ? AND org_id = ?',
      data.name, data.description, data.trigger, JSON.stringify(data.conditions), JSON.stringify(data.actions), data.is_active, nowIso(), row.id, auth.orgId);
    audit(auth, 'automation.update', 'automation', row.id, { name: data.name });
    emitOrg(auth.orgId, 'automations_update', {});
    res.json({ automation: get('SELECT * FROM automations WHERE id = ?', row.id) });
  } catch (e) { next(e); }
});

router.delete('/:id', requirePerm('automations.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = get<any>('SELECT id, name FROM automations WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!row) throw new ApiError(404, 'Automação não encontrada.');
    run("UPDATE automation_executions SET status = 'cancelled' WHERE automation_id = ? AND org_id = ? AND status = 'scheduled'", row.id, auth.orgId);
    run('DELETE FROM automations WHERE id = ? AND org_id = ?', row.id, auth.orgId);
    audit(auth, 'automation.delete', 'automation', row.id, { name: row.name });
    emitOrg(auth.orgId, 'automations_update', {});
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
