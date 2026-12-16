import { all, get, run } from './db.js';
import { jsonParse, normalize, nowIso, uid, emitOrg } from './lib.js';
import { notify } from './auth.js';
import { sendOutbound } from './outbound.js';

export const TRIGGER_LABELS: Record<string, string> = {
  message_received: 'Nova mensagem recebida',
  keyword: 'Palavra-chave na mensagem',
  human_requested: 'Pedido de atendimento humano',
  conversation_closed: 'Conversa encerrada',
};
export const ACTION_LABELS: Record<string, string> = {
  enable_ai: 'Manter atendimento com IA', handoff: 'Transferir para fila humana', assign: 'Atribuir a um operador',
  set_category: 'Mover para categoria', add_label: 'Adicionar etiqueta', add_tag: 'Adicionar tag ao contato',
  mark_important: 'Marcar como importante', set_status: 'Alterar status', follow_up: 'Acompanhamento sem resposta',
  notify: 'Criar notificação interna',
};

function closeOpenAssignments(orgId: string, conversationId: string) {
  run('UPDATE conversation_assignments SET ended_at = ? WHERE org_id = ? AND conversation_id = ? AND ended_at IS NULL', nowIso(), orgId, conversationId);
}

export function assignConversation(orgId: string, conversationId: string, userId: string | null, assignedBy: string | null, reason: string) {
  const now = nowIso();
  run('UPDATE conversations SET assigned_to = ?, mode = ?, status = ?, closed_at = NULL, updated_at = ? WHERE id = ? AND org_id = ?',
    userId, userId ? 'human' : 'human', userId ? 'open' : 'waiting', now, conversationId, orgId);
  closeOpenAssignments(orgId, conversationId);
  run('INSERT INTO conversation_assignments (id, org_id, conversation_id, assigned_to, assigned_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    uid(), orgId, conversationId, userId, assignedBy, reason, now);
}

function conditionsMatch(conditions: any, conv: any, text: string, trigger: string): boolean {
  const c = conditions || {};
  if (c.category_id && conv.category_id !== c.category_id) return false;
  if (c.mode && conv.mode !== c.mode) return false;
  if (c.status && conv.status !== c.status) return false;
  const keywords: string[] = Array.isArray(c.keywords) ? c.keywords.map((k: any) => normalize(String(k).trim())).filter(Boolean) : [];
  if (trigger === 'keyword' && keywords.length === 0) return false;
  if (keywords.length && (trigger === 'keyword' || trigger === 'message_received' || trigger === 'human_requested')) {
    const hay = normalize(text || '');
    const matchAll = c.keyword_mode === 'all';
    const ok = matchAll ? keywords.every((k) => hay.includes(k)) : keywords.some((k) => hay.includes(k));
    if (!ok) return false;
  }
  return true;
}

function executeAction(action: any, ctx: { orgId: string; conv: any; automation: any; conversationId: string; text: string }) {
  const { orgId, conversationId, automation } = ctx;
  const now = nowIso();
  const p = action?.params || action || {};
  switch (action?.type) {
    case 'enable_ai': {
      closeOpenAssignments(orgId, conversationId);
      run("UPDATE conversations SET mode = 'ai', assigned_to = NULL, status = 'open', closed_at = NULL, updated_at = ? WHERE id = ? AND org_id = ?", now, conversationId, orgId);
      return 'Conversa devolvida para a IA';
    }
    case 'handoff': {
      assignConversation(orgId, conversationId, null, null, `Automação: ${automation.name}`);
      notify(orgId, 'waiting', 'Cliente aguardando atendimento', `A automação "${automation.name}" transferiu uma conversa para a fila humana.`, `/conversations?id=${conversationId}`);
      return 'Conversa transferida para a fila humana';
    }
    case 'assign': {
      const user = get<any>("SELECT u.id, u.name FROM users u JOIN organization_members m ON m.user_id = u.id WHERE u.id = ? AND m.org_id = ? AND m.status = 'active'", p.user_id, orgId);
      if (!user) throw new Error('Operador informado não pertence à empresa ou está inativo.');
      assignConversation(orgId, conversationId, user.id, null, `Automação: ${automation.name}`);
      notify(orgId, 'assigned', 'Conversa atribuída a você', `Automação "${automation.name}" atribuiu uma conversa a ${user.name}.`, `/conversations?id=${conversationId}`, user.id);
      return `Atribuída a ${user.name}`;
    }
    case 'set_category': {
      if (!p.category_id) throw new Error('Categoria não informada.');
      const cat = get('SELECT id FROM conversation_categories WHERE id = ? AND org_id = ?', p.category_id, orgId);
      if (!cat) throw new Error('Categoria não encontrada.');
      run('UPDATE conversations SET category_id = ?, updated_at = ? WHERE id = ? AND org_id = ?', p.category_id, now, conversationId, orgId);
      return 'Categoria atualizada';
    }
    case 'add_label': {
      const label = String(p.label || '').trim().slice(0, 40);
      if (!label) throw new Error('Etiqueta não informada.');
      run('INSERT OR IGNORE INTO conversation_labels (id, org_id, conversation_id, label, created_at) VALUES (?, ?, ?, ?, ?)', uid(), orgId, conversationId, label, now);
      return `Etiqueta "${label}" adicionada`;
    }
    case 'add_tag': {
      const tag = String(p.tag || '').trim().slice(0, 40);
      if (!tag) throw new Error('Tag não informada.');
      const contact = get<any>('SELECT id, tags FROM contacts WHERE id = ? AND org_id = ?', ctx.conv.contact_id, orgId);
      if (!contact) throw new Error('Contato não encontrado.');
      const tags: string[] = jsonParse(contact.tags, []);
      if (!tags.includes(tag)) tags.push(tag);
      run('UPDATE contacts SET tags = ?, updated_at = ? WHERE id = ? AND org_id = ?', JSON.stringify(tags), now, contact.id, orgId);
      return `Tag "${tag}" adicionada ao contato`;
    }
    case 'mark_important': {
      run('UPDATE conversations SET is_important = 1, updated_at = ? WHERE id = ? AND org_id = ?', now, conversationId, orgId);
      return 'Conversa marcada como importante';
    }
    case 'set_status': {
      const status = ['open', 'waiting', 'closed'].includes(p.status) ? p.status : null;
      if (!status) throw new Error('Status inválido.');
      run('UPDATE conversations SET status = ?, closed_at = ?, updated_at = ? WHERE id = ? AND org_id = ?', status, status === 'closed' ? now : null, now, conversationId, orgId);
      return `Status alterado para ${status}`;
    }
    case 'follow_up': {
      const minutes = Math.trunc(Number(p.minutes));
      const message = String(p.message || '').trim();
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10080) throw new Error('O acompanhamento deve ter entre 1 minuto e 7 dias.');
      if (!message) throw new Error('Mensagem de acompanhamento não informada.');
      const existing = get("SELECT id FROM automation_executions WHERE org_id = ? AND automation_id = ? AND conversation_id = ? AND status = 'scheduled'", orgId, automation.id, conversationId);
      if (existing) return 'Já existe um acompanhamento agendado';
      const due = new Date(Date.now() + minutes * 60000).toISOString();
      run("INSERT INTO automation_executions (id, org_id, automation_id, conversation_id, status, detail, due_at, created_at) VALUES (?, ?, ?, ?, 'scheduled', ?, ?, ?)",
        uid(), orgId, automation.id, conversationId, JSON.stringify({ automation_id: automation.id, minutes, message }), due, now);
      return `Acompanhamento agendado para ${minutes} min`;
    }
    case 'notify': {
      const message = String(p.message || '').trim() || `Automação "${automation.name}" executada.`;
      notify(orgId, 'automation', automation.name, message, `/conversations?id=${conversationId}`, p.user_id || null);
      return 'Notificação criada';
    }
    default:
      throw new Error(`Ação desconhecida: ${action?.type}`);
  }
}

export async function runAutomations(orgId: string, trigger: string, conversationId: string, text = '', onlyAutomationId?: string): Promise<{ ran: number; convChanged: boolean }> {
  const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
  if (!conv) return { ran: 0, convChanged: false };
  const rows = all<any>('SELECT * FROM automations WHERE org_id = ? AND trigger_type = ? AND is_active = 1 ORDER BY created_at', orgId, trigger)
    .filter((a) => !onlyAutomationId || a.id === onlyAutomationId);
  let ran = 0;
  for (const automation of rows) {
    const conditions = jsonParse(automation.conditions, {});
    const fresh = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
    if (!fresh || !conditionsMatch(conditions, fresh, text, trigger)) continue;
    const actions: any[] = jsonParse(automation.actions, []);
    if (!actions.length) continue;
    const results: string[] = []; let failed = false; let error = '';
    for (const action of actions) {
      try {
        results.push(executeAction(action, { orgId, conv: fresh, automation, conversationId, text }));
      } catch (e: any) { failed = true; error = e?.message || 'Falha ao executar ação'; results.push(`Erro: ${error}`); }
    }
    ran++;
    run('INSERT INTO automation_executions (id, org_id, automation_id, conversation_id, status, detail, created_at, executed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      uid(), orgId, automation.id, conversationId, failed ? 'failed' : 'executed', JSON.stringify({ trigger, results, error: error || undefined }), nowIso(), nowIso());
    if (failed) {
      notify(orgId, 'automation_error', 'Falha em automação', `A automação "${automation.name}" falhou: ${error}`, '/automacoes');
    }
  }
  if (ran) emitOrg(orgId, 'conversation_update', { conversation_id: conversationId, conversation: get('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId) });
  const after = get<any>('SELECT mode, status, updated_at FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
  return { ran, convChanged: Boolean(after && (after.mode !== conv.mode || after.status !== conv.status)) };
}

export async function runDueFollowUps() {
  const now = nowIso();
  const due = all<any>("SELECT * FROM automation_executions WHERE status = 'scheduled' AND due_at <= ? ORDER BY due_at LIMIT 30", now);
  for (const ex of due) {
    const claimed = run("UPDATE automation_executions SET status = 'processing' WHERE id = ? AND status = 'scheduled'", ex.id);
    if (!claimed.changes) continue;
    const detail = jsonParse<any>(ex.detail, {});
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', ex.conversation_id, ex.org_id);
    const autom = detail.automation_id ? get<any>('SELECT id FROM automations WHERE id = ?', detail.automation_id) : null;
    const finish = (status: string, info: string) => run('UPDATE automation_executions SET status = ?, executed_at = ?, detail = ? WHERE id = ?', status, nowIso(), JSON.stringify({ ...detail, info }), ex.id);
    if (!conv) { finish('skipped', 'Conversa não existe mais'); continue; }
    if (conv.status === 'closed') { finish('skipped', 'Conversa encerrada'); continue; }
    if (conv.last_message_from !== 'contact') { finish('skipped', 'Já houve resposta'); continue; }
    if (conv.last_message_at && new Date(conv.last_message_at).getTime() > new Date(ex.created_at).getTime() + 1000) { finish('skipped', 'Cliente respondeu após o agendamento'); continue; }
    try {
      await sendOutbound({ orgId: ex.org_id, conversationId: conv.id, type: 'text', content: String(detail.message || ''), sentByAi: false });
      finish('executed', 'Acompanhamento enviado');
    } catch (e: any) {
      finish('failed', e?.message || 'Falha ao enviar acompanhamento');
      notify(ex.org_id, 'automation_error', 'Falha no acompanhamento', `Não foi possível enviar o acompanhamento: ${e?.message || 'erro desconhecido'}`, '/automacoes');
    }
  }
}
