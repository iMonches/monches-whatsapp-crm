import { all, get, run } from './db.js';
import { ApiError, emitOrg, jsonParse, normalize, nowIso, uid } from './lib.js';
import { notify } from './auth.js';
import { waEvents, type NormalizedInbound } from './wa-manager.js';
import { previewFor, saveMediaBuffer, sendOutbound, emitConversationUpdate, mimeToType } from './outbound.js';
import { runAutomations, assignConversation } from './automations.js';
import { agentApiKey, analyzeVideo, generateReply, getAgent, imageDataUrl, parseList, transcribeAudio, type ContactUpdates } from './ai.js';
import { businessStatus } from './hours.js';

const aiBusy = new Set<string>();
const aiPending = new Map<string, string>();

export function registerInboundListener() {
  waEvents.on('inbound', (payload: { orgId: string; instanceId: string; data: NormalizedInbound }) => {
    ingestInbound(payload.orgId, payload.instanceId, payload.data).catch((e) => console.error('[inbound]', e?.message || e));
  });
}

export async function ingestInbound(orgId: string, instanceId: string, data: NormalizedInbound): Promise<string | null> {
  const inst = get<any>('SELECT * FROM whatsapp_instances WHERE id = ? AND org_id = ?', instanceId, orgId);
  if (!inst) return null;
  if (!data.phone) return null;
  if (data.wa_message_id && get('SELECT id FROM messages WHERE wa_instance_id = ? AND wa_message_id = ?', instanceId, data.wa_message_id)) return null;

  const now = nowIso();
  const tsIso = new Date(data.timestamp || Date.now()).toISOString();
  if (data.timestamp && Date.now() - data.timestamp > 7 * 86400000) { /* mensagens antigas ainda são preservadas */ }

  let contact = get<any>('SELECT * FROM contacts WHERE org_id = ? AND phone = ?', orgId, data.phone);
  let newContact = false;
  if (!contact) {
    newContact = true;
    const id = uid();
    run(`INSERT INTO contacts (id, org_id, wa_instance_id, phone, name, push_name, avatar_url, tags, source, first_contact_at, last_contact_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'whatsapp', ?, ?, ?, ?)`,
    id, orgId, instanceId, data.phone, data.from_me ? data.phone : (data.push_name || data.phone), data.push_name || null, data.avatar_url || null, tsIso, now, now, now);
    contact = get<any>('SELECT * FROM contacts WHERE id = ?', id);
    const pipeline = get<any>('SELECT id FROM pipelines WHERE org_id = ? ORDER BY is_default DESC, created_at LIMIT 1', orgId);
    const stage = pipeline ? get<any>('SELECT id FROM pipeline_stages WHERE pipeline_id = ? ORDER BY position LIMIT 1', pipeline.id) : null;
    if (pipeline && stage) {
      run(`INSERT INTO opportunities (id, org_id, contact_id, pipeline_id, stage_id, title, value, status, owner_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 'open', NULL, ?, ?)`, uid(), orgId, id, pipeline.id, stage.id, `Oportunidade — ${data.from_me ? data.phone : (data.push_name || data.phone)}`, now, now);
    }
  } else {
    const updates: string[] = []; const params: any[] = [];
    if (data.push_name && !data.from_me) { updates.push('push_name = ?', 'name = COALESCE(NULLIF(name, phone), ?)'); params.push(data.push_name, data.push_name); }
    if (data.avatar_url && !data.from_me) { updates.push('avatar_url = ?'); params.push(data.avatar_url); }
    if (!data.from_me) { updates.push('last_contact_at = ?'); params.push(tsIso); }
    if (updates.length) { params.push(now, contact.id); run(`UPDATE contacts SET ${updates.join(', ')}, updated_at = ? WHERE id = ?`, ...params); contact = get<any>('SELECT * FROM contacts WHERE id = ?', contact.id); }
  }

  let conv = get<any>("SELECT * FROM conversations WHERE org_id = ? AND contact_id = ? AND wa_instance_id = ? AND status != 'closed' ORDER BY updated_at DESC LIMIT 1", orgId, contact.id, instanceId);
  if (!conv) {
    const agent = get<any>('SELECT is_active, auto_reply_enabled FROM ai_agents WHERE org_id = ?', orgId);
    const auto = inst.ai_enabled && agent?.is_active && agent?.auto_reply_enabled;
    const cat = get<any>("SELECT id FROM conversation_categories WHERE org_id = ? AND name = 'Novos clientes'", orgId);
    const cid = uid();
    run(`INSERT INTO conversations (id, org_id, contact_id, wa_instance_id, status, mode, category_id, assigned_to, is_important, unread_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'open', ?, ?, NULL, 0, 0, ?, ?)`,
    cid, orgId, contact.id, instanceId, auto ? 'ai' : 'human', cat?.id ?? null, now, now);
    conv = get<any>('SELECT * FROM conversations WHERE id = ?', cid);
  }

  let mediaUrl: string | null = null; let mediaMime: string | null = null; let mediaName: string | null = null; let mediaSize: number | null = null;
  if (data.media) {
    const saved = saveMediaBuffer(orgId, data.media.buffer, data.media.mime, data.media.name);
    mediaUrl = saved.url; mediaMime = saved.mime; mediaName = data.media.name; mediaSize = data.media.size;
  }
  const type = data.type || 'text';
  const content = data.text || '';
  // Entende áudio e vídeo recebidos antes de salvar: a transcrição/descrição fica junto da mensagem e alimenta a IA.
  let transcript: string | null = null;
  if (!data.from_me && data.media && (type === 'audio' || type === 'video')) {
    try {
      const agentRow = get<any>('SELECT * FROM ai_agents WHERE org_id = ?', orgId);
      if (agentRow) {
        transcript = type === 'audio'
          ? (await transcribeAudio(agentRow, data.media.buffer, data.media.mime) || null)
          : (await analyzeVideo(agentRow, data.media.buffer, data.media.mime) || null);
      }
    } catch (e: any) { console.error('[mídia] falha ao entender', type, ':', e?.message || e); }
  }
  const msgId = uid();
  let replyToId: string | null = null;
  if (data.reply_to_wa_id) {
    const orig = get<any>('SELECT id FROM messages WHERE conversation_id = ? AND wa_message_id = ?', conv.id, data.reply_to_wa_id);
    if (orig) replyToId = orig.id;
  }
  try {
    run(`INSERT INTO messages (id, org_id, conversation_id, wa_instance_id, direction, type, content, media_url, media_mime, media_name, media_size, caption, reply_to_id, wa_message_id, status, sent_by_user, sent_by_ai, created_at, transcript)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'delivered', NULL, 0, ?, ?)`,
    msgId, orgId, conv.id, instanceId, data.from_me ? 'out' : 'in', type, content, mediaUrl, mediaMime, mediaName, mediaSize, data.caption || null, replyToId, data.wa_message_id, now, transcript);
  } catch (e: any) {
    if (String(e?.message || '').includes('UNIQUE')) return null;
    throw e;
  }
  if (mediaUrl && mediaMime) {
    run('INSERT INTO message_attachments (id, org_id, message_id, url, mime, name, size, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      uid(), orgId, msgId, mediaUrl, mediaMime, mediaName, mediaSize, type, now);
  }
  const preview = previewFor(type, content, data.caption);
  if (data.from_me) {
    const firstResponse = conv.first_response_seconds == null ? Math.max(0, Math.round((Date.now() - new Date(conv.created_at).getTime()) / 1000)) : conv.first_response_seconds;
    run("UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_from = 'agent', first_response_seconds = COALESCE(first_response_seconds, ?), updated_at = ? WHERE id = ? AND org_id = ?",
      now, preview, firstResponse, now, conv.id, orgId);
  } else {
    run("UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_from = 'contact', unread_count = unread_count + 1, updated_at = ? WHERE id = ? AND org_id = ?",
      now, preview, now, conv.id, orgId);
  }
  const message = get<any>('SELECT * FROM messages WHERE id = ?', msgId);
  emitOrg(orgId, 'message', { conversation_id: conv.id, message });
  emitConversationUpdate(orgId, conv.id);

  if (!data.from_me) {
    if (newContact) {
      notify(orgId, 'new_contact', 'Novo cliente', `${contact.name || contact.phone} iniciou uma conversa no WhatsApp.`, `/conversations?id=${conv.id}`);
      emitOrg(orgId, 'contact_update', { contact_id: contact.id });
    }
    const fresh = get<any>('SELECT * FROM conversations WHERE id = ?', conv.id);
    if (fresh?.mode === 'human' && fresh.status === 'open') {
      notify(orgId, 'new_message', 'Nova mensagem', `${contact.name || contact.phone}: ${preview}`, `/conversations?id=${conv.id}`, fresh.assigned_to || null);
    }
    void runOrchestration(orgId, conv.id, content || data.caption || transcript || preview).catch((e) => console.error('[orchestrator]', e?.message || e));
  }
  return conv.id;
}

async function recentOutOfHoursSent(orgId: string, conversationId: string, text: string): Promise<boolean> {
  const last = all<any>('SELECT content FROM messages WHERE org_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT 8', orgId, conversationId);
  return last.some((m) => (m.content || '').trim() === text.trim());
}

async function sendOutOfHoursIfNeeded(orgId: string, conversationId: string): Promise<boolean> {
  const status = businessStatus(orgId);
  if (status.open) return false;
  const row = get<any>("SELECT value FROM settings WHERE org_id = ? AND key = 'out_of_hours_message'", orgId);
  const msg = row ? jsonParse<string>(row.value, '') : '';
  if (!msg?.trim()) return false;
  if (await recentOutOfHoursSent(orgId, conversationId, msg)) return false;
  try {
    await sendOutbound({ orgId, conversationId, type: 'text', content: msg, sentByAi: true, logFailure: true });
    return true;
  } catch (e: any) { console.error('[out-of-hours]', e?.message || e); return false; }
}

function notifyOnce(orgId: string, type: string, title: string, body: string, link: string) {
  const recent = get("SELECT id FROM notifications WHERE org_id = ? AND type = ? AND title = ? AND created_at > ?", orgId, type, title, new Date(Date.now() - 10 * 60000).toISOString());
  if (!recent) notify(orgId, type, title, body, link);
}

export async function performHandoff(orgId: string, conversationId: string, reason: string, opts: { notify?: boolean; runHumanTrigger?: boolean } = {}) {
  const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
  if (!conv) return;
  const contact = get<any>('SELECT * FROM contacts WHERE id = ?', conv.contact_id);
  const now = nowIso();
  assignConversation(orgId, conversationId, null, null, reason || 'Transferência para atendimento humano');
  run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
    uid(), orgId, conversationId, `Transferência automática para atendimento humano. Motivo: ${reason || 'não informado'}.`, now);
  if (opts.notify !== false) {
    notify(orgId, 'transferred', 'Atendimento aguardando humano', `${contact?.name || contact?.phone || 'Cliente'}: ${reason || 'transferido para a fila humana'}`, `/conversations?id=${conversationId}`);
  }
  await sendOutOfHoursIfNeeded(orgId, conversationId);
  emitConversationUpdate(orgId, conversationId);
  if (opts.runHumanTrigger !== false) {
    await runAutomations(orgId, 'human_requested', conversationId, reason || '').catch((e) => console.error('[automations]', e?.message || e));
  }
}

async function handleAiUnavailable(orgId: string, conversationId: string) {
  const now = nowIso();
  run("UPDATE conversations SET mode = 'human', status = 'waiting', assigned_to = NULL, updated_at = ? WHERE id = ? AND org_id = ?", now, conversationId, orgId);
  run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
    uid(), orgId, conversationId, 'Atendimento automático indisponível: a chave da API NVIDIA não está configurada ou o agente está inativo. A conversa aguarda um atendente humano.', now);
  notifyOnce(orgId, 'integration_error', 'IA indisponível', 'Uma conversa chegou e não pôde ser respondida pela IA. Verifique a configuração da NVIDIA em Inteligência artificial.', '/ia');
  await sendOutOfHoursIfNeeded(orgId, conversationId);
  emitConversationUpdate(orgId, conversationId);
}

function fmtBrDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

/** Monta o contexto do cliente (novo x antigo, dados salvos, histórico) para a IA saber como falar. */
export function buildClientContext(orgId: string, conv: any, contact: any): string {
  if (!contact) return '';
  const priorRows = all<any>(`SELECT id, status, ai_summary, last_message_preview, created_at, last_message_at
    FROM conversations WHERE org_id = ? AND contact_id = ? AND id != ? ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT 5`, orgId, contact.id, conv.id);
  const totalPrior = priorRows.length;
  const firstPrior = get<any>('SELECT created_at FROM conversations WHERE org_id = ? AND contact_id = ? AND id != ? ORDER BY created_at ASC LIMIT 1', orgId, contact.id, conv.id);
  const isReturning = totalPrior > 0;
  const rawName = (contact.name || '').trim();
  const placeholderName = !rawName || rawName === contact.phone || /^[.\-_*\s]+$/.test(rawName);
  const pushName = (contact.push_name || '').trim();
  const pushLabel = pushName && !/^[.\-_*\s]+$/.test(pushName) && pushName !== contact.phone ? pushName : 'não identificado (sem nome no WhatsApp)';
  const tags = (() => { try { const t = JSON.parse(contact.tags || '[]'); return Array.isArray(t) && t.length ? t.join(', ') : 'nenhuma'; } catch { return 'nenhuma'; } })();
  const lines: string[] = [];
  lines.push(`TIPO DE CLIENTE: ${isReturning
    ? `CLIENTE ANTIGO — já falou com o escritório antes (${totalPrior} conversa${totalPrior > 1 ? 's' : ''} anterior${totalPrior > 1 ? 'es' : ''}, primeira em ${fmtBrDate(firstPrior?.created_at || contact.first_contact_at || contact.created_at)}).`
    : 'CLIENTE NOVO — esta é a primeira conversa deste contato com o escritório.'}`);
  lines.push(`Nome no WhatsApp: ${pushLabel}. Nome salvo no CRM: ${placeholderName ? 'ainda não temos o nome completo (pergunte naturalmente se precisar)' : rawName}.`);
  lines.push(`Dados já salvos no CRM: nome completo: ${placeholderName ? 'não informado' : rawName}; CPF: ${contact.cpf || 'não informado'}; e-mail: ${contact.email || 'não informado'}; nº do processo: ${contact.process_number || 'não informado'}; empresa: ${contact.company || 'não informada'}; tags: ${tags}; observações: ${contact.notes || 'nenhuma'}.`);
  const opps = all<any>(`SELECT o.title, o.status, s.name AS stage_name FROM opportunities o LEFT JOIN pipeline_stages s ON s.id = o.stage_id
    WHERE o.contact_id = ? AND o.org_id = ? ORDER BY o.updated_at DESC LIMIT 3`, contact.id, orgId);
  if (opps.length) lines.push(`Oportunidades no Kanban: ${opps.map((o) => `${o.title} (${o.stage_name || 'sem etapa'}${o.status === 'won' ? ', ganha' : o.status === 'lost' ? ', perdida' : ''})`).join('; ')}.`);
  if (isReturning) {
    const hist = priorRows.map((r, i) => {
      const when = fmtBrDate(r.last_message_at || r.created_at);
      const status = r.status === 'closed' ? 'finalizada' : r.status === 'waiting' ? 'aguardando' : 'em andamento';
      const resumo = (r.ai_summary || r.last_message_preview || 'sem resumo').toString().replace(/\s+/g, ' ').slice(0, 220);
      return `${i + 1}) ${when} — ${status}: ${resumo}`;
    }).join(' | ');
    lines.push(`Conversas anteriores: ${hist}.`);
  }
  lines.push('Use essas informações para saber como falar (cliente novo x antigo), não repetir perguntas já respondidas e dar continuidade ao atendimento. Se o cliente antigo voltar com um assunto novo, atenda o novo assunto sem confundir com o anterior.');
  return lines.join('\n');
}

/** Salva no contato os dados que o próprio cliente informou no WhatsApp (nome, CPF, e-mail, processo, observações). */
function applyContactUpdates(orgId: string, conversationId: string, contactId: string, up: ContactUpdates) {
  const contact = get<any>('SELECT * FROM contacts WHERE id = ? AND org_id = ?', contactId, orgId);
  if (!contact) return;
  const now = nowIso();
  const sets: string[] = []; const params: any[] = []; const changed: string[] = [];
  const currentName = (contact.name || '').trim();
  const placeholder = !currentName || currentName === contact.phone || /^[.\-_*\s]+$/.test(currentName);
  let newName = '';
  if (up.full_name && up.full_name.toLowerCase() !== currentName.toLowerCase() && (placeholder || up.full_name.includes(' '))) {
    sets.push('name = ?'); params.push(up.full_name); changed.push(`nome: ${up.full_name}`); newName = up.full_name;
  }
  if (up.cpf && up.cpf !== (contact.cpf || '')) { sets.push('cpf = ?'); params.push(up.cpf); changed.push(`CPF: ${up.cpf}`); }
  if (up.email && up.email !== (contact.email || '')) { sets.push('email = ?'); params.push(up.email); changed.push(`e-mail: ${up.email}`); }
  if (up.process_number && up.process_number !== (contact.process_number || '')) { sets.push('process_number = ?'); params.push(up.process_number); changed.push(`nº do processo: ${up.process_number}`); }
  if (up.case_notes) {
    const notes = (contact.notes || '').trim();
    if (!notes.toLowerCase().includes(up.case_notes.toLowerCase())) {
      sets.push('notes = ?'); params.push((notes ? `${notes}\n${up.case_notes}` : up.case_notes).slice(0, 4000)); changed.push(`observação: ${up.case_notes}`);
    }
  }
  if (!sets.length) return;
  run(`UPDATE contacts SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND org_id = ?`, ...params, now, contactId, orgId);
  if (newName) run('UPDATE opportunities SET title = ?, updated_at = ? WHERE contact_id = ? AND org_id = ? AND title LIKE ?', `Oportunidade — ${newName}`, now, contactId, orgId, 'Oportunidade — %');
  emitOrg(orgId, 'contact_update', { contact_id: contactId });
  run('INSERT INTO internal_notes (id, org_id, conversation_id, contact_id, author_id, content, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)',
    uid(), orgId, conversationId, contactId, `Dados do cliente atualizados pelo atendimento: ${changed.join('; ')}.`, now);
}

async function processAi(orgId: string, conversationId: string, incomingText: string) {
  const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
  if (!conv || conv.status === 'closed' || conv.mode !== 'ai') return;
  const inst = get<any>('SELECT * FROM whatsapp_instances WHERE id = ? AND org_id = ?', conv.wa_instance_id, orgId);
  if (!inst || !inst.ai_enabled) return;
  const agent = getAgent(orgId);
  if (!agent.is_active || !agent.auto_reply_enabled) return;

  const keywords = parseList(agent.handoff_keywords).map((k) => normalize(k)).filter(Boolean);
  const wantsHuman = keywords.some((k) => normalize(incomingText || '').includes(k));
  if (wantsHuman) {
    await performHandoff(orgId, conversationId, 'Cliente pediu atendimento humano', {});
    return;
  }
  if (!agentApiKey(agent)) {
    await handleAiUnavailable(orgId, conversationId);
    return;
  }

  const historyRows = all<any>('SELECT direction, type, content, caption, media_url, media_mime, media_name, transcript FROM messages WHERE conversation_id = ? AND org_id = ? AND status != ? ORDER BY created_at DESC, rowid DESC LIMIT 30', conversationId, orgId, 'failed').reverse();
  let imageBudget = 4;
  const history: { role: 'user' | 'assistant'; content: any }[] = [];
  for (const m of historyRows) {
    const role: 'user' | 'assistant' = m.direction === 'in' ? 'user' : 'assistant';
    if (m.type === 'text') {
      const text = (m.content || '').trim();
      if (text) history.push({ role, content: text });
      continue;
    }
    if (m.type === 'audio') {
      const t = (m.transcript || '').trim();
      history.push({ role, content: role === 'user' ? (t ? `[Áudio do cliente transcrito: "${t}"]` : '[Áudio recebido do cliente, mas não foi possível ouvir. Responda com naturalidade pedindo para ele escrever ou reenviar o áudio, sem mencionar IA.]') : '[Áudio enviado]' });
      continue;
    }
    if (m.type === 'image' || m.type === 'sticker') {
      const caption = (m.caption || '').trim();
      if (role === 'user' && m.media_url && imageBudget > 0) {
        const img = await imageDataUrl(orgId, m.media_url);
        if (img) {
          imageBudget -= 1;
          const label = m.type === 'sticker' ? '[Figurinha enviada pelo cliente]' : `[Imagem enviada pelo cliente${caption ? ': ' + caption : ''}]`;
          history.push({ role, content: [{ type: 'text', text: label }, { type: 'image_url', image_url: { url: img.url } }] });
          continue;
        }
      }
      history.push({ role, content: `[${m.type === 'sticker' ? 'Figurinha' : 'Imagem'}${caption ? ': ' + caption : ''}]` });
      continue;
    }
    if (m.type === 'video') {
      const desc = (m.transcript || '').trim();
      if (role === 'user' && !desc) {
        history.push({ role, content: `[Vídeo recebido do cliente, mas não foi possível abrir o vídeo. Responda com naturalidade dizendo que não conseguiu ver direito e pergunte o que ele mostra, sem mencionar IA.${m.caption ? ' Legenda: ' + m.caption : ''}]` });
      } else {
        history.push({ role, content: `[Vídeo ${role === 'user' ? 'recebido' : 'enviado'}${desc ? ' — conteúdo: ' + desc : ''}${m.caption ? ': ' + m.caption : ''}]` });
      }
      continue;
    }
    history.push({ role, content: `[Documento${m.media_name ? ': ' + m.media_name : ''}${m.caption ? ' — ' + m.caption : ''}]` });
  }

  const contactRow = get<any>('SELECT * FROM contacts WHERE id = ? AND org_id = ?', conv.contact_id, orgId);
  const clientContext = buildClientContext(orgId, conv, contactRow);
  let result;
  try {
    result = await generateReply(orgId, history, 'live', clientContext);
  } catch (e: any) {
    console.error('[ai] falha ao gerar resposta:', e?.message || e);
    run('INSERT INTO internal_notes (id, org_id, conversation_id, author_id, content, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      uid(), orgId, conversationId, `Falha na IA: ${String(e?.message || 'erro desconhecido').slice(0, 500)}`, nowIso());
    notify(orgId, 'integration_error', 'Erro na integração com a NVIDIA', String(e?.message || 'Falha ao gerar resposta.').slice(0, 300), '/ia');
    await performHandoff(orgId, conversationId, `Falha na IA: ${String(e?.message || 'erro').slice(0, 160)}`, { runHumanTrigger: false });
    return;
  }

  const fresh = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
  if (!fresh || fresh.mode !== 'ai' || fresh.status === 'closed') return;
  if (result.summary || result.intent) {
    const summary = [result.intent && `Intenção: ${result.intent}`, result.summary].filter(Boolean).join(' · ').slice(0, 900);
    run('UPDATE conversations SET ai_summary = ?, updated_at = ? WHERE id = ? AND org_id = ?', summary, nowIso(), conversationId, orgId);
  }
  if (result.contact_updates) applyContactUpdates(orgId, conversationId, conv.contact_id, result.contact_updates);
  if (result.reply) {
    try {
      await sendOutbound({ orgId, conversationId, type: 'text', content: result.reply, sentByAi: true, logFailure: true });
    } catch (e: any) {
      notify(orgId, 'integration_error', 'Falha ao enviar resposta da IA', String(e?.message || 'Erro no envio pelo WhatsApp').slice(0, 300), '/whatsapp');
      await performHandoff(orgId, conversationId, 'Falha ao enviar a resposta automática pelo WhatsApp', { runHumanTrigger: false });
      return;
    }
  }
  if (result.handoff) {
    await performHandoff(orgId, conversationId, result.handoff_reason || 'A IA identificou necessidade de atendimento humano', { notify: true });
  } else {
    emitConversationUpdate(orgId, conversationId);
  }
}

export async function runOrchestration(orgId: string, conversationId: string, incomingText: string) {
  if (aiBusy.has(conversationId)) { aiPending.set(conversationId, incomingText); return; }
  aiBusy.add(conversationId);
  try {
    await runAutomations(orgId, 'message_received', conversationId, incomingText).catch((e) => console.error('[automations]', e?.message || e));
    await runAutomations(orgId, 'keyword', conversationId, incomingText).catch((e) => console.error('[automations]', e?.message || e));
    const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
    if (conv && conv.mode === 'ai' && conv.status !== 'closed') await processAi(orgId, conversationId, incomingText);
  } catch (e: any) {
    console.error('[orchestrator]', e?.message || e);
    notify(orgId, 'integration_error', 'Erro no atendimento automático', String(e?.message || 'Erro inesperado').slice(0, 300), '/conversations');
  } finally {
    aiBusy.delete(conversationId);
    const pendingText = aiPending.get(conversationId);
    if (pendingText !== undefined) {
      aiPending.delete(conversationId);
      const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
      if (conv && conv.mode === 'ai' && conv.status !== 'closed' && conv.last_message_from === 'contact') {
        void runOrchestration(orgId, conversationId, pendingText);
      }
    }
  }
}
