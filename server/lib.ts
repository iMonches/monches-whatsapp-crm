import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const uid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function jsonParse<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

/* ------------------------------- Segredos ------------------------------- */
export function appSecret(): string {
  const s = process.env.APP_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('APP_SECRET é obrigatório em produção (mínimo de 16 caracteres).');
  }
  return 'monches-dev-secret-change-in-production';
}

const encKey = () => crypto.scryptSync(appSecret(), 'monches-credentials-v1', 32);

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64')}.${tag.toString('base64')}.${enc.toString('base64')}`;
}

export function decryptSecret(value: string | null | undefined): string {
  if (!value) return '';
  try {
    const [v, ivB, tagB, dataB] = value.split('.');
    if (v !== 'v1') return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(ivB, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}
export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
export function hmac(value: string): string {
  return crypto.createHmac('sha256', appSecret()).update(value).digest('hex');
}
export function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

/* ------------------------------- E-mail ------------------------------- */
export function smtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}
export async function sendMail(to: string, subject: string, html: string, text: string): Promise<{ sent: boolean; error?: string }> {
  if (!smtpConfigured()) return { sent: false, error: 'SMTP não configurado' };
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT || 587) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    await transporter.sendMail({ from: process.env.SMTP_FROM, to, subject, html, text });
    return { sent: true };
  } catch (e: any) {
    console.error('[mail] falha ao enviar:', e?.message);
    return { sent: false, error: 'Falha no serviço de e-mail' };
  }
}

/* ------------------------------- Utilidades ------------------------------- */
export function onlyDigits(v: string): string { return (v || '').replace(/\D/g, ''); }
export function slugify(v: string): string {
  return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'empresa';
}
export function normalize(v: string): string {
  return (v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
export function asString(v: any, fallback = ''): string { return typeof v === 'string' ? v : fallback; }
export function asInt(v: any, fallback: number): number { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : fallback; }
export function asFloat(v: any, fallback: number): number { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
export function asBool(v: any, fallback = false): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === '1' || v === 'true') return true;
  if (v === 0 || v === '0' || v === 'false') return false;
  return fallback;
}
export function isEmail(v: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }
export function appUrl(): string { return (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, ''); }

/* ------------------------------- Eventos em tempo real ------------------------------- */
type Client = { id: string; orgId: string; res: any; userId: string };
const clients = new Set<Client>();
let clientSeq = 0;

export function subscribeEvents(orgId: string, userId: string, res: any): () => void {
  const c: Client = { id: `c${++clientSeq}`, orgId, userId, res };
  clients.add(c);
  res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  return () => { clients.delete(c); };
}
export function emitOrg(orgId: string, event: string, data: any) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) {
    if (c.orgId !== orgId) continue;
    try { c.res.write(payload); } catch { clients.delete(c); }
  }
}
export function emitToUser(orgId: string, userId: string, event: string, data: any) {
  const payload = `event: ${event}\ndata: ${JSON.stringify({ ...data, user_id: userId })}\n\n`;
  for (const c of clients) {
    if (c.orgId !== orgId || c.userId !== userId) continue;
    try { c.res.write(payload); } catch { clients.delete(c); }
  }
}
setInterval(() => {
  for (const c of clients) {
    try { c.res.write(': ping\n\n'); } catch { clients.delete(c); }
  }
}, 25000).unref();
