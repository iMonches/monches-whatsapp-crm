import { all, get, run } from './db.js';
import { emitOrg, jsonParse, nowIso, uid } from './lib.js';
import { generateOutreach, getAgent } from './ai.js';
import { ensureUploadedMedia, mimeToType, sendOutbound } from './outbound.js';

const active = new Set<string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function isCampaignRunning(id: string): boolean { return active.has(id); }

export function parseTargets(text: string): { name: string | null; phone: string }[] {
  const out: { name: string | null; phone: string }[] = [];
  const seen = new Set<string>();
  for (const rawLine of String(text || '').split(/\r?\n|;/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // Procura o primeiro trecho que parece telefone (com pelo menos 10 dígitos)
    const phoneMatch = line.match(/\+?\d[\d\s().-]{8,}\d/);
    let phone = '';
    let rest = line;
    if (phoneMatch) {
      phone = phoneMatch[0].replace(/\D/g, '');
      rest = (line.slice(0, phoneMatch.index!) + ' ' + line.slice(phoneMatch.index! + phoneMatch[0].length)).replace(/[()]/g, ' ').replace(/[,;|\t-]+/g, ' ').replace(/\s+/g, ' ').trim();
    } else {
      const digitsOnly = line.replace(/\D/g, '');
      if (digitsOnly.length >= 10 && digitsOnly.length <= 15) { phone = digitsOnly; rest = ''; }
    }
    if (!phone) continue;
    if (phone.length === 10 || phone.length === 11) phone = '55' + phone;
    if (phone.length < 12 || phone.length > 15) continue;
    if (seen.has(phone)) continue;
    seen.add(phone);
    const name = rest.replace(/^[\s,;:|\t-]+|[\s,;:|\t-]+$/g, '').slice(0, 100) || null;
    out.push({ name, phone });
  }
  return out;
}

export function normalizePhone(input: string): string {
  let phone = String(input || '').replace(/\D/g, '');
  if (phone.length === 10 || phone.length === 11) phone = '55' + phone;
  return phone;
}

export function renderTemplate(template: string, target: { name?: string | null; phone: string }): string {
  const name = (target.name || '').trim();
  const first = name ? name.split(/\s+/)[0] : '';
  return String(template || '')
    .replace(/\{\{\s*nome\s*\}\}/gi, name || 'tudo bem')
    .replace(/\{\{\s*primeiro_nome\s*\}\}/gi, first || '')
    .replace(/\{\{\s*telefone\s*\}\}/gi, target.phone || '')
    .replace(/\{\{\s*nome_completo\s*\}\}/gi, name || '');
}

function greetingFor(orgId: string): string {
  let hour = new Date().getHours();
  try {
    const tz = get<any>("SELECT value FROM settings WHERE org_id = ? AND key = 'timezone'", orgId)?.value;
    const zone = tz ? JSON.parse(tz) : 'America/Sao_Paulo';
    hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  } catch { /* usa hora local */ }
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function ensureConversation(orgId: string, instanceId: string, target: { name?: string | null; phone: string }): { contact: any; conversation: any } {
  const now = nowIso();
  let contact = get<any>('SELECT * FROM contacts WHERE org_id = ? AND phone = ?', orgId, target.phone);
  if (!contact) {
    const id = uid();
    run(`INSERT INTO contacts (id, org_id, wa_instance_id, phone, name, push_name, avatar_url, tags, source, first_contact_at, last_contact_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, '[]', 'campanha', ?, ?, ?, ?)`,
    id, orgId, instanceId, target.phone, target.name || target.phone, target.name || null, now, now, now, now);
    contact = get<any>('SELECT * FROM contacts WHERE id = ?', id);
    const pipeline = get<any>('SELECT id FROM pipelines WHERE org_id = ? ORDER BY is_default DESC, created_at LIMIT 1', orgId);
    const stage = pipeline ? get<any>('SELECT id FROM pipeline_stages WHERE pipeline_id = ? ORDER BY position LIMIT 1', pipeline.id) : null;
    if (pipeline && stage) {
      run(`INSERT INTO opportunities (id, org_id, contact_id, pipeline_id, stage_id, title, value, status, owner_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 'open', NULL, ?, ?)`, uid(), orgId, contact.id, pipeline.id, stage.id, `Oportunidade — ${target.name || target.phone}`, now, now);
    }
  }
  let conv = get<any>('SELECT * FROM conversations WHERE org_id = ? AND contact_id = ? AND wa_instance_id = ? ORDER BY updated_at DESC LIMIT 1', orgId, contact.id, instanceId);
  if (!conv) {
    const cat = get<any>("SELECT id FROM conversation_categories WHERE org_id = ? AND name = 'Novos clientes'", orgId);
    const cid = uid();
    run(`INSERT INTO conversations (id, org_id, contact_id, wa_instance_id, status, mode, category_id, assigned_to, is_important, unread_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'open', 'ai', ?, NULL, 0, 0, ?, ?)`, cid, orgId, contact.id, instanceId, cat?.id ?? null, now, now);
    conv = get<any>('SELECT * FROM conversations WHERE id = ?', cid);
  } else if (conv.status === 'closed' || conv.mode === 'human') {
    run("UPDATE conversations SET status = 'open', mode = 'ai', assigned_to = NULL, closed_at = NULL, updated_at = ? WHERE id = ?", now, conv.id);
    conv = get<any>('SELECT * FROM conversations WHERE id = ?', conv.id);
  }
  return { contact, conversation: conv };
}

async function runLoop(campaignId: string) {
  const initial = get<any>('SELECT * FROM campaigns WHERE id = ?', campaignId);
  if (!initial) return;
  try {
    while (true) {
      const cur = get<any>('SELECT * FROM campaigns WHERE id = ?', campaignId);
      if (!cur || cur.status !== 'running') break;
      const target = get<any>("SELECT * FROM campaign_targets WHERE campaign_id = ? AND status = 'pending' ORDER BY created_at, rowid LIMIT 1", campaignId);
      if (!target) {
        run("UPDATE campaigns SET status = 'done', finished_at = ?, updated_at = ? WHERE id = ? AND status = 'running'", nowIso(), nowIso(), campaignId);
        emitOrg(cur.org_id, 'campaign_update', { campaign_id: campaignId });
        break;
      }
      try {
        const inst = get<any>('SELECT * FROM whatsapp_instances WHERE id = ? AND org_id = ?', cur.instance_id, cur.org_id);
        if (!inst || inst.status !== 'connected') throw new Error('O número de WhatsApp selecionado não está conectado.');
        const agent = getAgent(cur.org_id);
        if (!agent.is_active) throw new Error('O agente de IA está desativado.');
        const { conversation } = ensureConversation(cur.org_id, inst.id, target);

        let message = '';
        if (cur.message_mode === 'template') {
          message = renderTemplate(cur.template || '', target);
        } else {
          try {
            message = await generateOutreach(cur.org_id, { name: target.name, phone: target.phone, instructions: cur.instructions || '', template: cur.fallback_template || null });
          } catch (e) {
            const fallback = renderTemplate(cur.fallback_template || cur.template || '', target);
            if (!fallback.trim()) throw e;
            message = fallback;
          }
        }
        message = (message || '').trim();
        if (!message) throw new Error('A IA não gerou a mensagem de abertura.');
        run('UPDATE campaign_targets SET message = ? WHERE id = ?', message.slice(0, 4000), target.id);

        await sendOutbound({ orgId: cur.org_id, conversationId: conversation.id, type: 'text', content: message, sentByAi: true, logFailure: true });

        const link = String(cur.link_text || '').trim();
        if (link) await sendOutbound({ orgId: cur.org_id, conversationId: conversation.id, type: 'text', content: link, sentByAi: true, logFailure: true });

        for (const att of jsonParse<any[]>(cur.attachments, [])) {
          const media = await ensureUploadedMedia(cur.org_id, att?.url);
          if (!media) continue;
          await sendOutbound({
            orgId: cur.org_id, conversationId: conversation.id, type: mimeToType(media.mime),
            content: att.caption || '', mediaUrl: att.url, sentByAi: true, logFailure: true,
          });
        }

        run("UPDATE campaign_targets SET status = 'sent', conversation_id = ?, sent_at = ?, error = NULL WHERE id = ?", conversation.id, nowIso(), target.id);
        run('UPDATE campaigns SET sent = sent + 1, updated_at = ? WHERE id = ?', nowIso(), campaignId);
        emitOrg(cur.org_id, 'message', { conversation_id: conversation.id });
        emitOrg(cur.org_id, 'campaign_update', { campaign_id: campaignId });
      } catch (e: any) {
        run("UPDATE campaign_targets SET status = 'failed', error = ?, sent_at = ? WHERE id = ?", String(e?.message || e).slice(0, 500), nowIso(), target.id);
        run('UPDATE campaigns SET failed = failed + 1, updated_at = ? WHERE id = ?', nowIso(), campaignId);
        emitOrg(initial.org_id, 'campaign_update', { campaign_id: campaignId });
      }

      // Intervalo entre envios (para reduzir risco de bloqueio do WhatsApp).
      const c2 = get<any>('SELECT delay_min, delay_max, status FROM campaigns WHERE id = ?', campaignId);
      if (!c2 || c2.status !== 'running') break;
      const min = Math.max(3, Number(c2.delay_min) || 10);
      const max = Math.max(min, Number(c2.delay_max) || 25);
      const seconds = min + Math.floor(Math.random() * (max - min + 1));
      for (let waited = 0; waited < seconds; waited += 2) {
        await sleep(2000);
        const s = get<any>('SELECT status FROM campaigns WHERE id = ?', campaignId);
        if (!s || s.status !== 'running') break;
      }
    }
  } catch (e: any) {
    console.error('[campanha]', campaignId, e?.message || e);
    run("UPDATE campaigns SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'running'", nowIso(), campaignId);
    emitOrg(initial.org_id, 'campaign_update', { campaign_id: campaignId });
  } finally {
    active.delete(campaignId);
  }
}

export function startCampaign(campaignId: string): boolean {
  if (active.has(campaignId)) return false;
  active.add(campaignId);
  const now = nowIso();
  run("UPDATE campaigns SET status = 'running', finished_at = NULL, updated_at = ? WHERE id = ? AND status IN ('draft', 'paused', 'failed')", now, campaignId);
  const row = get<any>('SELECT status FROM campaigns WHERE id = ?', campaignId);
  if (!row || row.status !== 'running') { active.delete(campaignId); return false; }
  void runLoop(campaignId);
  return true;
}

export function pauseCampaign(campaignId: string) {
  run("UPDATE campaigns SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'running'", nowIso(), campaignId);
}

export function campaignGreeting(orgId: string): string { return greetingFor(orgId); }

export function listCampaigns(orgId: string) {
  return all<any>(`SELECT c.*, i.name AS instance_name, i.phone_number AS instance_phone,
      (SELECT COUNT(*) FROM campaign_targets t WHERE t.campaign_id = c.id AND t.status = 'pending') AS pending,
      (SELECT COUNT(*) FROM campaign_targets t WHERE t.campaign_id = c.id AND t.status = 'sent') AS sent_count,
      (SELECT COUNT(*) FROM campaign_targets t WHERE t.campaign_id = c.id AND t.status = 'failed') AS failed_count
    FROM campaigns c LEFT JOIN whatsapp_instances i ON i.id = c.instance_id
    WHERE c.org_id = ? ORDER BY c.created_at DESC LIMIT 100`, orgId)
    .map((c) => ({ ...c, attachments: jsonParse(c.attachments, []), running: active.has(c.id) }));
}
