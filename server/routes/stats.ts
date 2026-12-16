import { Router, type Request, type Response, type NextFunction } from 'express';
import { all, get } from '../db.js';
import { asString, nowIso } from '../lib.js';
import { requireAuth, requirePerm } from '../auth.js';

const router = Router();
router.use(requireAuth);

function dayList(fromIso: string, toIso: string): string[] {
  const days: string[] = [];
  const start = new Date(fromIso.slice(0, 10) + 'T00:00:00.000Z');
  const end = new Date(toIso.slice(0, 10) + 'T00:00:00.000Z');
  for (let d = new Date(start); d <= end && days.length < 400; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
  return days;
}
function labelDay(day: string): string { return `${day.slice(8, 10)}/${day.slice(5, 7)}`; }

router.get('/dashboard', requirePerm('conversations.view'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const orgId = auth.orgId;
    const now = nowIso();
    const conv = get<any>(`SELECT COUNT(*) total,
      SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) open,
      SUM(CASE WHEN status = 'waiting' THEN 1 ELSE 0 END) waiting,
      SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) closed,
      SUM(CASE WHEN EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id AND m.sent_by_ai = 1) THEN 1 ELSE 0 END) ai_handled,
      SUM(CASE WHEN EXISTS (SELECT 1 FROM conversation_assignments a WHERE a.conversation_id = conversations.id) THEN 1 ELSE 0 END) transferred,
      AVG(CASE WHEN first_response_seconds IS NOT NULL THEN first_response_seconds END) avg_response,
      SUM(CASE WHEN status = 'closed' AND resolved_by_ai = 1 THEN 1 ELSE 0 END) ai_resolved
      FROM conversations WHERE org_id = ?`, orgId);
    const contacts = get<any>('SELECT COUNT(*) n FROM contacts WHERE org_id = ?', orgId);
    const online = get<any>(`SELECT COUNT(DISTINCT s.user_id) n FROM sessions s JOIN organization_members m ON m.user_id = s.user_id AND m.org_id = ?
      WHERE m.status = 'active' AND s.last_seen_at >= ? AND s.expires_at > ?`, orgId, new Date(Date.now() - 5 * 60000).toISOString(), now);
    const pendingKnowledge = get<any>("SELECT COUNT(*) n FROM ai_knowledge WHERE org_id = ? AND status = 'pending'", orgId);
    const agent = get<any>('SELECT name, model, is_active, auto_reply_enabled, api_key_enc FROM ai_agents WHERE org_id = ?', orgId);
    const envKey = Boolean(process.env.NVIDIA_API_KEY);
    const closed = conv.closed || 0; const aiResolved = conv.ai_resolved || 0;

    const start = new Date(); start.setUTCHours(0, 0, 0, 0); start.setUTCDate(start.getUTCDate() - 13);
    const startIso = start.toISOString();
    const convSeries = all<any>('SELECT substr(created_at, 1, 10) day, COUNT(*) n FROM conversations WHERE org_id = ? AND created_at >= ? GROUP BY day', orgId, startIso);
    const msgSeries = all<any>("SELECT substr(created_at, 1, 10) day, COUNT(*) total, SUM(CASE WHEN sent_by_ai = 1 THEN 1 ELSE 0 END) ai, SUM(CASE WHEN direction = 'in' THEN 1 ELSE 0 END) inbound FROM messages WHERE org_id = ? AND created_at >= ? GROUP BY day", orgId, startIso);
    const days = dayList(startIso, now);
    const series = days.map((day) => {
      const ms = msgSeries.find((m) => m.day === day);
      return {
        day, label: labelDay(day), atendimentos: convSeries.find((c) => c.day === day)?.n || 0,
        mensagens: ms?.total || 0, ia: ms?.ai || 0, recebidas: ms?.inbound || 0,
      };
    });

    const recent = all<any>(`SELECT c.id, c.status, c.mode, c.last_message_preview, c.last_message_at, c.unread_count, ct.name AS contact_name, ct.phone AS contact_phone, ct.avatar_url
      FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.org_id = ? ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 6`, orgId);
    const whatsapp = all<any>('SELECT id, name, status, phone_number, display_name FROM whatsapp_instances WHERE org_id = ? ORDER BY created_at', orgId);
    const opportunities = get<any>(`SELECT COUNT(*) total, SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) won, SUM(CASE WHEN status = 'lost' THEN 1 ELSE 0 END) lost,
      COALESCE(SUM(CASE WHEN status = 'open' THEN value ELSE 0 END), 0) open_value, COALESCE(SUM(CASE WHEN status = 'won' THEN value ELSE 0 END), 0) won_value FROM opportunities WHERE org_id = ?`, orgId);

    res.json({
      metrics: {
        total_conversations: conv.total || 0, open_conversations: conv.open || 0, waiting_conversations: conv.waiting || 0,
        closed_conversations: closed, ai_handled: conv.ai_handled || 0, transferred: conv.transferred || 0, total_clients: contacts.n || 0,
        online_operators: online.n || 0, avg_response_seconds: conv.avg_response != null ? Math.round(conv.avg_response) : null,
        auto_resolution_rate: closed > 0 ? Math.round((aiResolved / closed) * 1000) / 10 : 0, ai_resolved: aiResolved,
        pending_knowledge: pendingKnowledge.n || 0,
      },
      ai: { name: agent?.name || 'Assistente', model: agent?.model || null, active: Boolean(agent?.is_active), auto_reply_enabled: Boolean(agent?.auto_reply_enabled), has_key: Boolean(agent?.api_key_enc) || envKey },
      opportunities: { total: opportunities.total || 0, won: opportunities.won || 0, lost: opportunities.lost || 0, open_value: opportunities.open_value || 0, won_value: opportunities.won_value || 0 },
      series, recent, whatsapp,
    });
  } catch (e) { next(e); }
});

router.get('/reports', requirePerm('reports.view'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const orgId = auth.orgId;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(asString(req.query.to)) ? asString(req.query.to) : nowIso().slice(0, 10);
    const fromDefault = new Date(new Date(to + 'T00:00:00.000Z').getTime() - 29 * 86400000).toISOString().slice(0, 10);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(asString(req.query.from)) ? asString(req.query.from) : fromDefault;
    if (from > to) { res.status(400).json({ error: 'A data inicial deve ser anterior à data final.' }); return; }
    const span = Math.round((new Date(to + 'T00:00:00.000Z').getTime() - new Date(from + 'T00:00:00.000Z').getTime()) / 86400000);
    if (span > 366) { res.status(400).json({ error: 'O período máximo do relatório é de 366 dias.' }); return; }
    const fromIso = `${from}T00:00:00.000Z`; const toIso = `${to}T23:59:59.999Z`;
    const userId = asString(req.query.user_id); const instanceId = asString(req.query.instance_id); const categoryId = asString(req.query.category_id);

    const where = ['c.org_id = ?', 'c.created_at >= ?', 'c.created_at <= ?']; const params: any[] = [orgId, fromIso, toIso];
    if (userId) { where.push('c.assigned_to = ?'); params.push(userId); }
    if (instanceId) { where.push('c.wa_instance_id = ?'); params.push(instanceId); }
    if (categoryId) { where.push('c.category_id = ?'); params.push(categoryId); }
    const cond = where.join(' AND ');

    const conv = get<any>(`SELECT COUNT(*) total, SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) closed,
      SUM(CASE WHEN resolved_by_ai = 1 THEN 1 ELSE 0 END) ai_resolved,
      SUM(CASE WHEN EXISTS (SELECT 1 FROM conversation_assignments a WHERE a.conversation_id = c.id) THEN 1 ELSE 0 END) transferred,
      AVG(CASE WHEN first_response_seconds IS NOT NULL THEN first_response_seconds END) avg_response
      FROM conversations c WHERE ${cond}`, ...params);
    const msgs = get<any>(`SELECT COALESCE(SUM(CASE WHEN m.direction = 'in' THEN 1 ELSE 0 END), 0) incoming,
      COALESCE(SUM(CASE WHEN m.direction = 'out' THEN 1 ELSE 0 END), 0) outgoing,
      COALESCE(SUM(CASE WHEN m.sent_by_ai = 1 THEN 1 ELSE 0 END), 0) ai_messages
      FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE ${cond} AND m.created_at >= ? AND m.created_at <= ?`, ...params, fromIso, toIso);
    const newContacts = get<any>('SELECT COUNT(*) n FROM contacts WHERE org_id = ? AND created_at >= ? AND created_at <= ?', orgId, fromIso, toIso);
    const oppWhere = ['o.org_id = ?', 'o.created_at >= ?', 'o.created_at <= ?']; const oppParams: any[] = [orgId, fromIso, toIso];
    if (userId) { oppWhere.push('o.owner_id = ?'); oppParams.push(userId); }
    if (instanceId || categoryId) { oppWhere.push('o.conversation_id IN (SELECT c.id FROM conversations c WHERE ' + cond + ')'); oppParams.push(...params); }
    const opp = get<any>(`SELECT COUNT(*) total, COALESCE(SUM(CASE WHEN o.status = 'won' THEN 1 ELSE 0 END), 0) won, COALESCE(SUM(CASE WHEN o.status = 'lost' THEN 1 ELSE 0 END), 0) lost,
      COALESCE(SUM(CASE WHEN o.status = 'won' THEN o.value ELSE 0 END), 0) won_value, COALESCE(SUM(CASE WHEN o.status = 'open' THEN o.value ELSE 0 END), 0) open_value
      FROM opportunities o WHERE ${oppWhere.join(' AND ')}`, ...oppParams);
    const won = opp.won || 0, lost = opp.lost || 0;
    const conversion = won + lost > 0 ? Math.round((won / (won + lost)) * 1000) / 10 : 0;

    const convDay = all<any>(`SELECT substr(c.created_at, 1, 10) day, COUNT(*) n, SUM(CASE WHEN c.resolved_by_ai = 1 THEN 1 ELSE 0 END) ai FROM conversations c WHERE ${cond} GROUP BY day`, ...params);
    const msgDay = all<any>(`SELECT substr(m.created_at, 1, 10) day, COUNT(*) total, SUM(CASE WHEN m.sent_by_ai = 1 THEN 1 ELSE 0 END) ai FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE ${cond} AND m.created_at >= ? AND m.created_at <= ? GROUP BY day`, ...params, fromIso, toIso);
    const series = dayList(fromIso, toIso).map((day) => ({ day, label: labelDay(day), conversas: convDay.find((x) => x.day === day)?.n || 0, mensagens: msgDay.find((x) => x.day === day)?.total || 0, ia: msgDay.find((x) => x.day === day)?.ai || 0 }));

    const byOperator = all<any>(`SELECT u.id, u.name, m.role,
        (SELECT COUNT(*) FROM conversations c WHERE c.org_id = ? AND c.assigned_to = u.id AND c.created_at >= ? AND c.created_at <= ?) conversations,
        (SELECT COUNT(*) FROM conversations c WHERE c.org_id = ? AND c.assigned_to = u.id AND c.status = 'closed' AND c.created_at >= ? AND c.created_at <= ?) closed,
        (SELECT COUNT(*) FROM messages msg WHERE msg.org_id = ? AND msg.sent_by_user = u.id AND msg.direction = 'out' AND msg.created_at >= ? AND msg.created_at <= ?) messages_sent
      FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.status = 'active' ORDER BY conversations DESC, u.name`,
    orgId, fromIso, toIso, orgId, fromIso, toIso, orgId, fromIso, toIso, orgId);
    const byCategory = all<any>(`SELECT COALESCE(cat.name, 'Sem categoria') name, COUNT(*) n FROM conversations c LEFT JOIN conversation_categories cat ON cat.id = c.category_id WHERE ${cond} GROUP BY cat.name ORDER BY n DESC`, ...params);
    const byInstance = all<any>(`SELECT COALESCE(i.name, 'Sem número') name, COUNT(*) n FROM conversations c LEFT JOIN whatsapp_instances i ON i.id = c.wa_instance_id WHERE ${cond} GROUP BY i.name ORDER BY n DESC`, ...params);
    const byMode = get<any>(`SELECT SUM(CASE WHEN c.mode = 'ai' THEN 1 ELSE 0 END) ai, SUM(CASE WHEN c.mode = 'human' THEN 1 ELSE 0 END) human FROM conversations c WHERE ${cond}`, ...params);

    res.json({
      period: { from, to },
      filters: {
        operators: all<any>(`SELECT u.id, u.name FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.status = 'active' ORDER BY u.name`, orgId),
        instances: all<any>('SELECT id, name FROM whatsapp_instances WHERE org_id = ? ORDER BY name', orgId),
        categories: all<any>('SELECT id, name FROM conversation_categories WHERE org_id = ? ORDER BY position, name', orgId),
      },
      totals: {
        conversations: conv.total || 0, closed: conv.closed || 0, ai_resolved: conv.ai_resolved || 0, transferred: conv.transferred || 0,
        avg_response_seconds: conv.avg_response != null ? Math.round(conv.avg_response) : null,
        new_contacts: newContacts.n || 0, messages_in: msgs.incoming || 0, messages_out: msgs.outgoing || 0, ai_messages: msgs.ai_messages || 0,
        auto_resolution_rate: (conv.closed || 0) > 0 ? Math.round(((conv.ai_resolved || 0) / conv.closed) * 1000) / 10 : 0,
        opportunities_total: opp.total || 0, won, lost, won_value: opp.won_value || 0, open_value: opp.open_value || 0, conversion_rate: conversion,
        ai_mode_conversations: byMode.ai || 0, human_mode_conversations: byMode.human || 0,
      },
      series, by_operator: byOperator, by_category: byCategory, by_instance: byInstance,
    });
  } catch (e) { next(e); }
});

export default router;
