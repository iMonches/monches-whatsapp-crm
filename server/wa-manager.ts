import makeWASocket, {
  useMultiFileAuthState, fetchLatestBaileysVersion, downloadMediaMessage, DisconnectReason, Browsers,
  type WAMessage,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { all, get, run } from './db.js';
import { AUTH_DIR } from './db.js';
import { ApiError, decryptSecret, emitOrg, encryptSecret, jsonParse, nowIso, onlyDigits, uid } from './lib.js';
import { notify } from './auth.js';

export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const logger = pino({ level: 'silent' });

export interface CloudConfig {
  phone_number_id?: string; access_token_enc?: string; app_secret_enc?: string; verify_token_enc?: string;
}

export interface NormalizedInbound {
  wa_message_id: string;
  phone: string;
  push_name?: string | null;
  avatar_url?: string | null;
  from_me: boolean;
  type: string;
  text: string;
  caption?: string | null;
  reply_to_wa_id?: string | null;
  media?: { buffer: Buffer; mime: string; name: string; size: number } | null;
  timestamp: number;
  source: 'baileys' | 'cloud';
}

export const waEvents = new EventEmitter();
waEvents.setMaxListeners(50);

interface SessionState {
  instanceId: string; orgId: string; sock: any | null; manualClose: boolean; reconnectTimer: NodeJS.Timeout | null;
  attempts: number; qr: string | null; connecting: boolean;
}

const states = new Map<string, SessionState>();

function getInstanceRow(instanceId: string) {
  return get<any>('SELECT * FROM whatsapp_instances WHERE id = ?', instanceId);
}

function getState(instanceId: string): SessionState {
  let s = states.get(instanceId);
  if (!s) {
    const row = getInstanceRow(instanceId);
    s = { instanceId, orgId: row?.org_id || '', sock: null, manualClose: false, reconnectTimer: null, attempts: 0, qr: null, connecting: false };
    states.set(instanceId, s);
  }
  return s;
}

function setDbStatus(instanceId: string, patch: { status?: string; phone_number?: string | null; display_name?: string | null; last_error?: string | null; connected_at?: string | null }) {
  const row = getInstanceRow(instanceId);
  if (!row) return;
  const next = {
    status: patch.status ?? row.status, phone_number: patch.phone_number !== undefined ? patch.phone_number : row.phone_number,
    display_name: patch.display_name !== undefined ? patch.display_name : row.display_name,
    last_error: patch.last_error !== undefined ? patch.last_error : row.last_error,
    connected_at: patch.connected_at !== undefined ? patch.connected_at : row.connected_at,
  };
  run('UPDATE whatsapp_instances SET status = ?, phone_number = ?, display_name = ?, last_error = ?, connected_at = ?, updated_at = ? WHERE id = ?',
    next.status, next.phone_number, next.display_name, next.last_error, next.connected_at, nowIso(), instanceId);
  const existing = get('SELECT id FROM whatsapp_sessions WHERE instance_id = ?', instanceId);
  if (existing) run('UPDATE whatsapp_sessions SET status = ?, updated_at = ? WHERE instance_id = ?', next.status, nowIso(), instanceId);
  else run('INSERT INTO whatsapp_sessions (id, org_id, instance_id, status, auth_state_path, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    uid(), row.org_id, instanceId, next.status, path.join(AUTH_DIR, instanceId), nowIso());
  emitOrg(row.org_id, 'whatsapp_status', publicInstance(instanceId, states.get(instanceId)?.qr ?? null));
}

export function publicInstance(instanceId: string, qrOverride?: string | null) {
  const row = getInstanceRow(instanceId);
  if (!row) return null;
  const st = states.get(instanceId);
  const cfg = jsonParse<CloudConfig>(row.config, {});
  return {
    id: row.id, org_id: row.org_id, name: row.name, provider: row.provider, status: row.status,
    phone_number: row.phone_number, display_name: row.display_name, external_id: row.external_id,
    ai_enabled: Boolean(row.ai_enabled), last_error: row.last_error, connected_at: row.connected_at,
    created_at: row.created_at, updated_at: row.updated_at,
    qr_code: row.status === 'awaiting_qr' ? (qrOverride ?? st?.qr ?? null) : null,
    cloud_phone_number_id: cfg.phone_number_id || null,
    has_cloud_token: Boolean(cfg.access_token_enc), has_cloud_secret: Boolean(cfg.app_secret_enc),
  };
}

export function listInstances(orgId: string) {
  return all<any>('SELECT id FROM whatsapp_instances WHERE org_id = ? ORDER BY created_at', orgId).map((r) => publicInstance(r.id));
}

export function getInstance(orgId: string, instanceId: string) {
  const row = getInstanceRow(instanceId);
  if (!row || row.org_id !== orgId) throw new ApiError(404, 'Número de WhatsApp não encontrado.');
  return row;
}

function phoneFromJid(jid: string | null | undefined): string {
  if (!jid) return '';
  const user = jid.split('@')[0].split(':')[0];
  return onlyDigits(user);
}

function jidToPhone(key: any): string {
  const alt = key?.remoteJidAlt;
  if (typeof alt === 'string' && alt.endsWith('@s.whatsapp.net')) return phoneFromJid(alt);
  const jid = key?.remoteJid;
  if (typeof jid === 'string' && jid.endsWith('@s.whatsapp.net')) return phoneFromJid(jid);
  if (typeof jid === 'string' && jid.endsWith('@lid')) return phoneFromJid(alt || jid);
  return '';
}

function unwrapMessage(msg: any): any {
  let m = msg?.message;
  for (let i = 0; i < 6 && m; i++) {
    const next = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message || m.documentWithCaptionMessage?.message;
    if (!next) break;
    m = next;
  }
  return m || {};
}

function safeExt(mime: string, originalName?: string | null): string {
  const fromName = originalName ? path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '') : '';
  if (fromName && fromName.length <= 8) return fromName;
  const map: Record<string, string> = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
    'video/mp4': '.mp4', 'video/3gpp': '.3gp', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a',
    'application/pdf': '.pdf', 'text/plain': '.txt', 'application/zip': '.zip', 'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  };
  return map[mime] || '.bin';
}

async function normalizeBaileysMessage(sock: any, msg: WAMessage): Promise<NormalizedInbound | null> {
  const key: any = msg.key || {};
  if (!key.remoteJid) return null;
  if (String(key.remoteJid).endsWith('@g.us') || key.remoteJid === 'status@broadcast' || String(key.remoteJid).endsWith('@newsletter')) return null;
  const fromMe = Boolean(key.fromMe);
  const ownPhone = phoneFromJid(sock?.user?.id || '');
  let phone = jidToPhone(key);
  if (!phone) return null;
  if (fromMe && ownPhone && phone === ownPhone) return null;
  const content = unwrapMessage(msg);
  const ts = Number(msg.messageTimestamp || Math.floor(Date.now() / 1000)) * (Number(msg.messageTimestamp || 0) > 1e12 ? 1 : 1000);
  const base: NormalizedInbound = {
    wa_message_id: key.id || uid(), phone, from_me: fromMe, type: 'text', text: '', timestamp: Number.isFinite(ts) ? ts : Date.now(), source: 'baileys',
  };
  if (!fromMe) {
    base.push_name = (msg as any).pushName || null;
    try {
      const target = typeof key.remoteJidAlt === 'string' && key.remoteJidAlt.endsWith('@s.whatsapp.net') ? key.remoteJidAlt : key.remoteJid;
      base.avatar_url = (await sock.profilePictureUrl(target, 'image')) || null;
    } catch { base.avatar_url = null; }
  }
  const download = async (kind: string, node: any, defaultMime: string): Promise<NormalizedInbound['media']> => {
    try {
      const buffer = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
      if (!buffer || buffer.length > MAX_MEDIA_BYTES) return null;
      const mime = String(node?.mimetype || defaultMime).split(';')[0].trim().toLowerCase();
      const size = buffer.length;
      return { buffer, mime, name: node?.fileName || `${kind}-${(key.id || 'media').slice(0, 12)}${safeExt(mime, node?.fileName)}`, size };
    } catch (e: any) {
      console.error('[whatsapp] falha ao baixar mídia:', e?.message || e);
      return null;
    }
  };

  if (typeof content.conversation === 'string') { base.type = 'text'; base.text = content.conversation; }
  else if (content.extendedTextMessage?.text) { base.type = 'text'; base.text = content.extendedTextMessage.text; }
  else if (content.imageMessage) { base.type = 'image'; base.caption = content.imageMessage.caption || null; base.text = base.caption || ''; base.media = await download('imagem', content.imageMessage, 'image/jpeg'); }
  else if (content.videoMessage) { base.type = 'video'; base.caption = content.videoMessage.caption || null; base.text = base.caption || ''; base.media = await download('video', content.videoMessage, 'video/mp4'); }
  else if (content.audioMessage) { base.type = 'audio'; base.text = ''; base.media = await download('audio', content.audioMessage, 'audio/ogg'); }
  else if (content.documentMessage) { base.type = 'document'; base.caption = content.documentMessage.caption || null; base.text = base.caption || content.documentMessage.fileName || 'Documento'; base.media = await download('documento', content.documentMessage, 'application/octet-stream'); }
  else if (content.documentWithCaptionMessage) { base.type = 'document'; base.text = 'Documento'; }
  else if (content.stickerMessage) { base.type = 'sticker'; base.text = ''; base.media = await download('sticker', content.stickerMessage, 'image/webp'); }
  else if (content.buttonsResponseMessage) { base.type = 'text'; base.text = content.buttonsResponseMessage.selectedDisplayText || content.buttonsResponseMessage.selectedButtonId || ''; }
  else if (content.listResponseMessage) { base.type = 'text'; base.text = content.listResponseMessage.title || content.listResponseMessage.singleSelectReply?.selectedRowId || ''; }
  else if (content.templateButtonReplyMessage) { base.type = 'text'; base.text = content.templateButtonReplyMessage.selectedDisplayText || ''; }
  else if (content.reactionMessage) { return null; }
  else if (content.protocolMessage || content.senderKeyDistributionMessage) { return null; }
  else { base.type = 'text'; base.text = 'Mensagem recebida (' + (Object.keys(content)[0] || 'desconhecida') + ')'; }
  base.reply_to_wa_id = content.extendedTextMessage?.contextInfo?.stanzaId || content.imageMessage?.contextInfo?.stanzaId || content.videoMessage?.contextInfo?.stanzaId || null;
  return base;
}

async function connectInternal(instanceId: string) {
  const row = getInstanceRow(instanceId);
  if (!row) return;
  const st = getState(instanceId);
  if (st.connecting) return;
  if (row.provider !== 'baileys') throw new ApiError(400, 'Esta instância usa a API oficial. Configure o webhook no provedor.');
  st.connecting = true;
  st.manualClose = false;
  st.qr = null;
  try {
    if (st.reconnectTimer) { clearTimeout(st.reconnectTimer); st.reconnectTimer = null; }
    if (st.sock) { try { st.sock.end(undefined); } catch { /* ignore */ } st.sock = null; }
    setDbStatus(instanceId, { status: 'connecting', last_error: null });
    const authDir = path.join(AUTH_DIR, instanceId);
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version: [number, number, number] | undefined;
    try { version = (await fetchLatestBaileysVersion()).version; } catch { version = undefined; }
    const sock: any = makeWASocket({
      auth: state, version, logger, browser: Browsers.ubuntu('Chrome'), markOnlineOnConnect: false, syncFullHistory: false,
      shouldIgnoreJid: (jid: string) => jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter'),
    });
    st.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (update: any) => {
      try {
        if (update.qr) {
          st.qr = await QRCode.toDataURL(update.qr, { width: 320, margin: 1, color: { dark: '#0c100f', light: '#ffffff' } });
          st.attempts = 0;
          setDbStatus(instanceId, { status: 'awaiting_qr', last_error: null });
          emitOrg(row.org_id, 'whatsapp_qr', { instance_id: instanceId, qr_code: st.qr });
        }
        if (update.connection === 'open') {
          st.qr = null; st.attempts = 0;
          const phone = phoneFromJid(sock.user?.id || '');
          const name = sock.user?.name || (sock.user as any)?.verifiedName || null;
          setDbStatus(instanceId, { status: 'connected', phone_number: phone || null, display_name: name, last_error: null, connected_at: nowIso() });
        }
        if (update.connection === 'close') {
          const code = (update.lastDisconnect?.error as any)?.output?.statusCode;
          const errMsg = update.lastDisconnect?.error?.message || 'Conexão encerrada';
          st.sock = null; st.qr = null;
          if (st.manualClose) {
            setDbStatus(instanceId, { status: 'disconnected', last_error: null });
            return;
          }
          if (code === DisconnectReason.loggedOut || code === 401 || code === 403) {
            try { fs.rmSync(authDir, { recursive: true, force: true }); } catch { /* ignore */ }
            setDbStatus(instanceId, { status: 'disconnected', last_error: 'Sessão encerrada pelo WhatsApp. Leia um novo QR Code.', phone_number: null });
            notify(row.org_id, 'whatsapp_disconnected', 'WhatsApp desconectado', `${row.name}: a sessão foi encerrada. Leia um novo QR Code para reconectar.`, '/whatsapp');
            return;
          }
          if (code === DisconnectReason.connectionReplaced || code === 440) {
            setDbStatus(instanceId, { status: 'disconnected', last_error: 'Outra sessão assumiu esta conta do WhatsApp.' });
            notify(row.org_id, 'whatsapp_disconnected', 'Sessão substituída', `${row.name}: outra sessão assumiu esta conta.`, '/whatsapp');
            return;
          }
          st.attempts += 1;
          const delay = Math.min(30000, 3000 * st.attempts);
          setDbStatus(instanceId, { status: 'reconnecting', last_error: errMsg });
          if (st.attempts === 1) notify(row.org_id, 'whatsapp_disconnected', 'Conexão do WhatsApp caiu', `${row.name}: tentando reconectar automaticamente.`, '/whatsapp');
          st.reconnectTimer = setTimeout(() => { st.reconnectTimer = null; connectInternal(instanceId).catch((e) => console.error('[whatsapp] reconnect:', e?.message)); }, delay);
        }
      } catch (e: any) { console.error('[whatsapp] connection.update:', e?.message || e); }
    });
    sock.ev.on('messages.upsert', async (ev: any) => {
      if (ev.type !== 'notify') return;
      for (const msg of ev.messages || []) {
        try {
          const normalized = await normalizeBaileysMessage(sock, msg);
          if (normalized) waEvents.emit('inbound', { orgId: row.org_id, instanceId, data: normalized });
        } catch (e: any) { console.error('[whatsapp] messages.upsert:', e?.message || e); }
      }
    });
  } catch (e: any) {
    const msg = e?.message || 'Falha ao iniciar sessão do WhatsApp';
    setDbStatus(instanceId, { status: 'error', last_error: msg });
    st.attempts += 1;
    if (!st.manualClose) {
      const delay = Math.min(30000, 4000 * st.attempts);
      st.reconnectTimer = setTimeout(() => { st.reconnectTimer = null; connectInternal(instanceId).catch(() => undefined); }, delay);
      setDbStatus(instanceId, { status: 'reconnecting', last_error: msg });
    }
    throw new ApiError(502, msg);
  } finally {
    st.connecting = false;
  }
}

export async function connectInstance(instanceId: string) {
  const st = getState(instanceId);
  if (st.reconnectTimer) { clearTimeout(st.reconnectTimer); st.reconnectTimer = null; }
  st.attempts = 0; st.manualClose = false;
  await connectInternal(instanceId);
}

export async function disconnectInstance(instanceId: string, manual = true) {
  const row = getInstanceRow(instanceId);
  const st = getState(instanceId);
  st.manualClose = manual;
  if (st.reconnectTimer) { clearTimeout(st.reconnectTimer); st.reconnectTimer = null; }
  st.qr = null; st.attempts = 0;
  const sock = st.sock; st.sock = null;
  if (sock) {
    try { await Promise.race([sock.logout(), new Promise((r) => setTimeout(r, 4000))]); } catch { /* ignore */ }
    try { sock.end(undefined); } catch { /* ignore */ }
  }
  if (row?.provider === 'baileys' && manual) {
    try { fs.rmSync(path.join(AUTH_DIR, instanceId), { recursive: true, force: true }); } catch { /* ignore */ }
  }
  if (row) setDbStatus(instanceId, { status: 'disconnected', phone_number: manual ? null : row.phone_number, last_error: null });
}

export async function deleteInstance(instanceId: string) {
  const row = getInstanceRow(instanceId);
  if (!row) return;
  await disconnectInstance(instanceId, true);
  states.delete(instanceId);
  run('DELETE FROM whatsapp_instances WHERE id = ?', instanceId);
  emitOrg(row.org_id, 'whatsapp_removed', { instance_id: instanceId });
}

export async function initWhatsAppManager() {
  const rows = all<any>("SELECT id FROM whatsapp_instances WHERE provider = 'baileys' AND status IN ('connected','connecting','awaiting_qr','reconnecting')");
  for (const r of rows) {
    connectInstance(r.id).catch((e) => console.error('[whatsapp] restauração:', e?.message));
  }
}

export async function shutdownWhatsApp() {
  for (const [id, st] of states) {
    st.manualClose = true;
    if (st.reconnectTimer) clearTimeout(st.reconnectTimer);
    try { st.sock?.end?.(undefined); } catch { /* ignore */ }
    run("UPDATE whatsapp_instances SET status = 'disconnected' WHERE id = ? AND status != 'connected'", id);
  }
}

function cloudConfig(row: any): CloudConfig { return jsonParse<CloudConfig>(row.config, {}); }

async function sendCloud(row: any, phone: string, payload: { type: string; text?: string; media?: { buffer: Buffer; mime: string; name: string } }): Promise<string> {
  const cfg = cloudConfig(row);
  const token = decryptSecret(cfg.access_token_enc);
  if (!cfg.phone_number_id || !token) throw new ApiError(409, 'API oficial não configurada: informe phone_number_id e token de acesso.');
  if (row.status !== 'connected') throw new ApiError(409, 'Número da API oficial não está ativo.');
  const base = `https://graph.facebook.com/v21.0/${cfg.phone_number_id}`;
  const to = onlyDigits(phone);
  if (payload.media) {
    const fd = new FormData();
    fd.append('messaging_product', 'whatsapp');
    fd.append('type', payload.media.mime);
    fd.append('file', new Blob([new Uint8Array(payload.media.buffer)], { type: payload.media.mime }), payload.media.name);
    const up = await fetch(`${base}/media`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
    const upJson: any = await up.json().catch(() => ({}));
    if (!up.ok || !upJson.id) throw new ApiError(502, `Falha ao enviar mídia à API oficial: ${upJson?.error?.message || up.status}`);
    const typeMap: Record<string, string> = { image: 'image', video: 'video', audio: 'audio', document: 'document', sticker: 'sticker' };
    const type = typeMap[payload.type] || 'document';
    const mediaObj: any = { id: upJson.id };
    if (payload.text) mediaObj.caption = payload.text;
    if (type === 'document') mediaObj.filename = payload.media.name;
    const res = await fetch(`${base}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to, type, [type]: mediaObj }) });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(502, `Falha ao enviar mensagem à API oficial: ${json?.error?.message || res.status}`);
    return json?.messages?.[0]?.id || uid();
  }
  const res = await fetch(`${base}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { preview_url: false, body: payload.text || '' } }) });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(502, `Falha ao enviar mensagem à API oficial: ${json?.error?.message || res.status}`);
  return json?.messages?.[0]?.id || uid();
}

export interface SendPayload {
  type: 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker';
  text?: string; media?: { buffer: Buffer; mime: string; name: string };
  quoted?: { wa_message_id: string; from_me: boolean; text?: string } | null;
}

export async function sendViaWhatsApp(instanceId: string, phone: string, payload: SendPayload): Promise<string> {
  const row = getInstanceRow(instanceId);
  if (!row) throw new ApiError(404, 'Instância de WhatsApp não encontrada.');
  if (row.provider === 'cloud') return sendCloud(row, phone, payload);
  const st = states.get(instanceId);
  const sock = st?.sock;
  if (!sock || row.status !== 'connected') throw new ApiError(409, 'WhatsApp não está conectado. Conecte o número em WhatsApp antes de enviar mensagens.');
  const jid = `${onlyDigits(phone)}@s.whatsapp.net`;
  const opts: any = {};
  if (payload.quoted) {
    opts.quoted = {
      key: { remoteJid: jid, fromMe: Boolean(payload.quoted.from_me), id: payload.quoted.wa_message_id },
      message: { conversation: payload.quoted.text || ' ' },
    };
  }
  let content: any;
  if (payload.media) {
    const m = payload.media;
    const caption = payload.text || undefined;
    if (payload.type === 'image') content = { image: m.buffer, caption, mimetype: m.mime };
    else if (payload.type === 'video') content = { video: m.buffer, caption, mimetype: m.mime };
    else if (payload.type === 'audio') content = { audio: m.buffer, mimetype: m.mime, ptt: true };
    else if (payload.type === 'sticker') content = { sticker: m.buffer };
    else content = { document: m.buffer, mimetype: m.mime, fileName: m.name, caption };
  } else {
    content = { text: payload.text || '' };
  }
  try {
    const result = await sock.sendMessage(jid, content, opts);
    return result?.key?.id || uid();
  } catch (e: any) {
    throw new ApiError(502, `Falha ao enviar pelo WhatsApp: ${e?.message || 'erro desconhecido'}`);
  }
}

export async function downloadCloudMedia(row: any, mediaId: string): Promise<{ buffer: Buffer; mime: string } | null> {
  try {
    const cfg = cloudConfig(row);
    const token = decryptSecret(cfg.access_token_enc);
    if (!token || !mediaId) return null;
    const metaRes = await fetch(`https://graph.facebook.com/v21.0/${mediaId}`, { headers: { Authorization: `Bearer ${token}` } });
    const meta: any = await metaRes.json();
    if (!meta?.url) return null;
    const bin = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
    if (!bin.ok) return null;
    const ab = await bin.arrayBuffer();
    if (ab.byteLength > MAX_MEDIA_BYTES) return null;
    return { buffer: Buffer.from(ab), mime: meta.mime_type || bin.headers.get('content-type') || 'application/octet-stream' };
  } catch { return null; }
}

export function cloudConfigHelpers() { return { encryptSecret }; }
