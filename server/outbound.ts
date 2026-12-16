import fs from 'node:fs';
import path from 'node:path';
import { get, run, UPLOADS_DIR } from './db.js';
import { ApiError, appUrl, emitOrg, nowIso, uid } from './lib.js';
import { sendViaWhatsApp, type SendPayload } from './wa-manager.js';

export type MediaType = 'image' | 'video' | 'audio' | 'document' | 'sticker';
export const MEDIA_TYPES: MediaType[] = ['image', 'video', 'audio', 'document', 'sticker'];

export function mimeToType(mime: string): MediaType {
  if (mime.startsWith('image/')) return mime === 'image/webp' ? 'sticker' : 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

export function safeExt(mime: string, originalName?: string | null): string {
  const fromName = originalName ? path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '') : '';
  if (fromName && fromName.length <= 8) return fromName;
  const map: Record<string, string> = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4',
    'video/3gpp': '.3gp', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'application/pdf': '.pdf',
    'text/plain': '.txt', 'application/zip': '.zip', 'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  };
  return map[mime] || '.bin';
}

const ALLOWED_MIME_PREFIXES = ['image/', 'video/', 'audio/'];
const ALLOWED_DOC_MIME = new Set([
  'application/pdf', 'text/plain', 'text/csv', 'application/zip', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/octet-stream', 'application/json',
]);
export function isAllowedMime(mime: string): boolean {
  return ALLOWED_MIME_PREFIXES.some((p) => mime.startsWith(p)) || ALLOWED_DOC_MIME.has(mime);
}

export function saveMediaBuffer(orgId: string, buffer: Buffer, mime: string, originalName?: string | null): { url: string; filename: string; size: number; mime: string } {
  const dir = path.join(UPLOADS_DIR, orgId);
  fs.mkdirSync(dir, { recursive: true });
  const filename = `${uid()}${safeExt(mime, originalName)}`;
  fs.writeFileSync(path.join(dir, filename), buffer);
  return { url: `/api/files/${orgId}/${filename}`, filename, size: buffer.length, mime };
}

export function readUploadedMedia(orgId: string, url: string): { buffer: Buffer; filename: string; mime: string } | null {
  const m = /^\/api\/files\/([a-zA-Z0-9-]+)\/([a-zA-Z0-9._-]+)$/.exec(url || '');
  if (!m || m[1] !== orgId) return null;
  const full = path.join(UPLOADS_DIR, orgId, m[2]);
  if (!fs.existsSync(full)) return null;
  const ext = path.extname(m[2]).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4',
    '.3gp': 'video/3gpp', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.pdf': 'application/pdf', '.txt': 'text/plain',
    '.csv': 'text/csv', '.zip': 'application/zip', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.json': 'application/json',
  };
  return { buffer: fs.readFileSync(full), filename: m[2], mime: map[ext] || 'application/octet-stream' };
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
    const media = readUploadedMedia(orgId, input.mediaUrl);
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
