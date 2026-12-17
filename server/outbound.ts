import fs from 'node:fs';
import path from 'node:path';
import { get, run, UPLOADS_DIR } from './db.js';
import { downloadUploadBackup, queueUploadBackup } from './backup.js';
import { ApiError, appUrl, emitOrg, nowIso, uid } from './lib.js';
import { sendViaWhatsApp, type SendPayload } from './wa-manager.js';

export type MediaType = 'image' | 'video' | 'audio' | 'document' | 'sticker';
export const MEDIA_TYPES: MediaType[] = ['image', 'video', 'audio', 'document', 'sticker'];

export function normalizeMime(mime: string): string {
  return String(mime || 'application/octet-stream').split(';')[0].trim().toLowerCase();
}

export function mimeToType(mime: string): MediaType {
  const base = normalizeMime(mime);
  if (base.startsWith('image/')) return base === 'image/webp' ? 'sticker' : 'image';
  if (base.startsWith('video/')) return 'video';
  if (base.startsWith('audio/')) return 'audio';
  return 'document';
}

export function safeExt(mime: string, originalName?: string | null): string {
  const base = normalizeMime(mime);
  const fromName = originalName ? path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '') : '';
  if (fromName && fromName.length <= 8) return fromName;
  const map: Record<string, string> = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4',
    'video/3gpp': '.3gp', 'video/webm': '.webm', 'audio/ogg': '.ogg', 'audio/opus': '.ogg', 'audio/mpeg': '.mp3',
    'audio/mp4': '.m4a', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/webm': '.webm', 'application/pdf': '.pdf',
    'text/plain': '.txt', 'application/zip': '.zip', 'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  };
  return map[base] || '.bin';
}

/** Descobre o tipo real do arquivo pelos primeiros bytes (útil para arquivos antigos com extensão .bin). */
export function sniffMime(buffer: Buffer): string {
  if (!buffer || buffer.length < 4) return 'application/octet-stream';
  const head = buffer.subarray(0, 16);
  const ascii = (start: number, end: number) => head.subarray(start, end).toString('latin1');
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(4, 8) === 'ftyp') return 'video/mp4';
  if (ascii(0, 4) === '%PDF') return 'application/pdf';
  if (ascii(0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'audio/webm';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  if (buffer.length > 8 && ascii(4, 8) === 'moov') return 'video/mp4';
  return 'application/octet-stream';
}

const ALLOWED_MIME_PREFIXES = ['image/', 'video/', 'audio/'];
const ALLOWED_DOC_MIME = new Set([
  'application/pdf', 'text/plain', 'text/csv', 'application/zip', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/octet-stream', 'application/json',
]);
export function isAllowedMime(mime: string): boolean {
  const base = normalizeMime(mime);
  return ALLOWED_MIME_PREFIXES.some((p) => base.startsWith(p)) || ALLOWED_DOC_MIME.has(base);
}

export function saveMediaBuffer(orgId: string, buffer: Buffer, mime: string, originalName?: string | null): { url: string; filename: string; size: number; mime: string } {
  const dir = path.join(UPLOADS_DIR, orgId);
  fs.mkdirSync(dir, { recursive: true });
  const cleanMime = normalizeMime(mime) || 'application/octet-stream';
  const filename = `${uid()}${safeExt(cleanMime, originalName)}`;
  fs.writeFileSync(path.join(dir, filename), buffer);
  queueUploadBackup(orgId, filename, buffer, cleanMime);
  return { url: `/api/files/${orgId}/${filename}`, filename, size: buffer.length, mime: cleanMime };
}

export function readUploadedMedia(orgId: string, url: string): { buffer: Buffer; filename: string; mime: string } | null {
  const m = /^\/api\/files\/([a-zA-Z0-9-]+)\/([a-zA-Z0-9._-]+)$/.exec(url || '');
  if (!m || m[1] !== orgId) return null;
  const full = path.join(UPLOADS_DIR, orgId, m[2]);
  if (!fs.existsSync(full)) return null;
  const ext = path.extname(m[2]).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4',
    '.3gp': 'video/3gpp', '.webm': 'video/webm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav',
    '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.zip': 'application/zip', '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.json': 'application/json',
  };
  const buffer = fs.readFileSync(full);
  let mime = map[ext] || 'application/octet-stream';
  if (!map[ext] || mime === 'application/octet-stream') {
    const sniffed = sniffMime(buffer);
    if (sniffed !== 'application/octet-stream') mime = sniffed;
  }
  return { buffer, filename: m[2], mime };
}

/** Igual a readUploadedMedia, mas baixa do Supabase Storage quando o arquivo não está no disco local. */
export async function ensureUploadedMedia(orgId: string, url: string): Promise<{ buffer: Buffer; filename: string; mime: string } | null> {
  const local = readUploadedMedia(orgId, url);
  if (local) return local;
  const m = /^\/api\/files\/([a-zA-Z0-9-]+)\/([a-zA-Z0-9._-]+)$/.exec(url || '');
  if (!m || m[1] !== orgId) return null;
  const buffer = await downloadUploadBackup(orgId, m[2]);
  if (!buffer) return null;
  try {
    const dir = path.join(UPLOADS_DIR, orgId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, m[2]), buffer);
  } catch { /* serve direto do buffer baixado */ }
  return readUploadedMedia(orgId, url) || { buffer, filename: m[2], mime: 'application/octet-stream' };
}

export function previewFor(type: string, content: string | null, caption?: string | null): string {
  if (type === 'text') return (content || '').slice(0, 240);
  const text = caption || content || '';
  const labels: Record<string, string> = { image: 'Imagem', video: 'Vídeo', audio: 'Áudio', document: 'Documento', sticker: 'Figurinha' };
  return (text ? `${labels[type] || 'Mídia'}: ${text}` : labels[type] || 'Mídia').slice(0, 240);
}

export function emitConversationUpdate(orgId: string, conversationId: string, extra: Record<string, any> = {}) {
  const c = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
  if (c) emitOrg(orgId, 'conversation_update', { conversation_id: conversationId, conversation: c, ...extra });
}

export interface OutboundInput {
  orgId: string; conversationId: string; type?: 'text' | MediaType; content?: string;
  mediaUrl?: string; replyToId?: string | null; sentByUserId?: string | null; sentByAi?: boolean; logFailure?: boolean;
}

export async function sendOutbound(input: OutboundInput) {
  const { orgId, conversationId } = input;
  const conv = get<any>('SELECT * FROM conversations WHERE id = ? AND org_id = ?', conversationId, orgId);
  if (!conv) throw new ApiError(404, 'Conversa não encontrada.');
  const contact = get<any>('SELECT * FROM contacts WHERE id = ? AND org_id = ?', conv.contact_id, orgId);
  if (!contact) throw new ApiError(404, 'Contato não encontrado.');
  const type = input.type || 'text';
  let content = (input.content || '').trim();
  let mediaUrl: string | null = null; let mediaMime: string | null = null; let mediaName: string | null = null; let mediaSize: number | null = null;
  let payload: SendPayload = { type: 'text', text: content };
  let caption: string | null = null;

  if (type !== 'text') {
    if (!input.mediaUrl) throw new ApiError(400, 'Arquivo de mídia ausente.');
    const media = await ensureUploadedMedia(orgId, input.mediaUrl);
    if (!media) throw new ApiError(400, 'Arquivo de mídia não encontrado. Envie o arquivo novamente.');
    if (media.buffer.length > 25 * 1024 * 1024) throw new ApiError(400, 'O arquivo excede o limite de 25 MB do WhatsApp.');
    mediaUrl = input.mediaUrl; mediaMime = media.mime; mediaName = media.filename; mediaSize = media.buffer.length;
    caption = content || null;
    payload = { type, text: content || undefined, media: { buffer: media.buffer, mime: media.mime, name: media.filename } };
  } else if (!content) {
    throw new ApiError(400, 'Escreva uma mensagem antes de enviar.');
  }

  let replyToId: string | null = null; let replyToWaId: string | null = null;
  if (input.replyToId) {
    const orig = get<any>('SELECT * FROM messages WHERE id = ? AND conversation_id = ? AND org_id = ?', input.replyToId, conversationId, orgId);
    if (orig) {
      replyToId = orig.id; replyToWaId = orig.wa_message_id;
      if (orig.wa_message_id && type === 'text') payload.quoted = { wa_message_id: orig.wa_message_id, from_me: orig.direction === 'out', text: orig.content || orig.caption || '[mídia]' };
    }
  }
  if (!conv.wa_instance_id) throw new ApiError(409, 'Conversa sem número de WhatsApp vinculado.');
  if (!contact.phone) throw new ApiError(409, 'Contato sem telefone válido.');

  const now = nowIso();
  let waId: string;
  try {
    waId = await sendViaWhatsApp(conv.wa_instance_id, contact.phone, payload);
  } catch (e: any) {
    if (input.logFailure) {
      const failedId = uid();
      run(`INSERT INTO messages (id, org_id, conversation_id, wa_instance_id, direction, type, content, media_url, media_mime, media_name, media_size, caption, reply_to_id, wa_message_id, status, error, sent_by_user, sent_by_ai, created_at)
           VALUES (?, ?, ?, ?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'failed', ?, ?, ?, ?)`,
      failedId, orgId, conversationId, conv.wa_instance_id, type, type === 'text' ? content : (caption || ''), mediaUrl, mediaMime, mediaName, mediaSize, caption, replyToId, String(e?.message || 'Falha no envio').slice(0, 500), input.sentByUserId || null, input.sentByAi ? 1 : 0, now);
      const failed = get<any>('SELECT * FROM messages WHERE id = ?', failedId);
      emitOrg(orgId, 'message', { conversation_id: conversationId, message: failed });
    }
    throw e;
  }

  const id = uid();
  const preview = previewFor(type, content, caption);
  const firstResponse = conv.first_response_seconds == null ? Math.max(0, Math.round((Date.now() - new Date(conv.created_at).getTime()) / 1000)) : conv.first_response_seconds;
  run(`INSERT INTO messages (id, org_id, conversation_id, wa_instance_id, direction, type, content, media_url, media_mime, media_name, media_size, caption, reply_to_id, wa_message_id, status, sent_by_user, sent_by_ai, created_at)
       VALUES (?, ?, ?, ?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)`,
  id, orgId, conversationId, conv.wa_instance_id, type, type === 'text' ? content : (caption || ''), mediaUrl, mediaMime, mediaName, mediaSize, caption, replyToId, waId || null, input.sentByUserId || null, input.sentByAi ? 1 : 0, now);
  if (mediaUrl && mediaMime) {
    run('INSERT INTO message_attachments (id, org_id, message_id, url, mime, name, size, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      uid(), orgId, id, mediaUrl, mediaMime, mediaName, mediaSize, type, now);
  }
  run(`UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_from = 'agent', first_response_seconds = COALESCE(first_response_seconds, ?), updated_at = ? WHERE id = ? AND org_id = ?`,
    now, preview, firstResponse, now, conversationId, orgId);
  const message = get<any>('SELECT * FROM messages WHERE id = ?', id);
  emitOrg(orgId, 'message', { conversation_id: conversationId, message });
  emitConversationUpdate(orgId, conversationId);
  return message;
}
