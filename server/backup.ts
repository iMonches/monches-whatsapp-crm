/**
 * Cópia de segurança automática no Supabase Storage (plano gratuito).
 *
 * O banco SQLite continua sendo o banco de trabalho (rápido e síncrono), mas o
 * Render gratuito apaga o disco a cada deploy/reinício. Este módulo mantém uma
 * cópia do banco, dos arquivos enviados e das sessões do WhatsApp no bucket
 * privado do Supabase e restaura tudo automaticamente quando o servidor inicia
 * com o disco vazio.
 *
 * Variáveis de ambiente: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e, opcional,
 * SUPABASE_BUCKET (padrão "monches-backups"). A chave fica só no servidor.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

export interface BackupState {
  configured: boolean;
  ok: boolean;
  last_sync_at: string | null;
  last_error: string | null;
  restored_from_cloud: boolean;
}

const state: BackupState = { configured: false, ok: true, last_sync_at: null, last_error: null, restored_from_cloud: false };

let blocked = false; // restauração falhou: não sobrescreve a cópia da nuvem
let dirty = false;
let rev = 0;
let syncing = false;
let bucketReady = false;
let baileysUploadedSig = '';
let tick = 0;
let timer: NodeJS.Timeout | null = null;
let snapshotFn: (() => Buffer) | null = null;
let authDirPath = '';

function cfg() {
  let url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '').trim();
  const bucket = (process.env.SUPABASE_BUCKET || 'monches-backups').trim() || 'monches-backups';
  return { url, key, bucket, ok: Boolean(url && key) };
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const c = cfg();
  return { apikey: c.key, Authorization: `Bearer ${c.key}`, ...extra };
}

function objectUrl(objPath: string): string {
  const c = cfg();
  const safe = objPath.split('/').map(encodeURIComponent).join('/');
  return `${c.url}/storage/v1/object/${encodeURIComponent(c.bucket)}/${safe}`;
}

async function ensureBucket(): Promise<void> {
  if (bucketReady) return;
  const c = cfg();
  if (!c.ok) return;
  const h = headers();
  try {
    const r = await fetch(`${c.url}/storage/v1/bucket/${encodeURIComponent(c.bucket)}`, { headers: h });
    if (r.ok) { bucketReady = true; return; }
  } catch { /* tenta criar abaixo */ }
  const cr = await fetch(`${c.url}/storage/v1/bucket`, {
    method: 'POST',
    headers: { ...h, 'content-type': 'application/json' },
    body: JSON.stringify({ id: c.bucket, name: c.bucket, public: false }),
  });
  const text = await cr.text().catch(() => '');
  if (cr.ok || /already exists|duplicate/i.test(text)) { bucketReady = true; return; }
  throw new Error(`não foi possível preparar o bucket "${c.bucket}" (${cr.status}): ${text.slice(0, 180)}`);
}

async function sbPut(objPath: string, body: Buffer, contentType: string): Promise<void> {
  const c = cfg();
  if (!c.ok) throw new Error('Supabase Storage não configurado.');
  let lastErr = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await ensureBucket();
      const r = await fetch(objectUrl(objPath), {
        method: 'PUT',
        headers: headers({ 'content-type': contentType, 'x-upsert': 'true' }),
        body: body as any,
      });
      if (r.ok) return;
      const text = await r.text().catch(() => '');
      lastErr = `${r.status} ${text.slice(0, 160)}`;
      if (/bucket/i.test(text)) bucketReady = false;
    } catch (e: any) {
      lastErr = String(e?.message || e);
    }
    await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
  }
  throw new Error(`envio de ${objPath} falhou: ${lastErr}`);
}

async function sbGet(objPath: string, timeoutMs = 60000): Promise<Buffer | null> {
  const c = cfg();
  if (!c.ok) throw new Error('Supabase Storage não configurado.');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${objectUrl(objPath)}?t=${Date.now()}`, { headers: headers(), signal: ctrl.signal });
    if (r.status === 404) return null;
    if (r.status === 400) {
      const text = await r.text().catch(() => '');
      if (/not[_ ]?found|does not exist/i.test(text)) return null;
      throw new Error(`GET ${objPath}: 400 ${text.slice(0, 160)}`);
    }
    if (!r.ok) throw new Error(`GET ${objPath}: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  } finally {
    clearTimeout(t);
  }
}

/* ------------------------------- Banco de dados ------------------------------- */

export async function restoreDbIfMissing(dbPath: string): Promise<boolean> {
  if (!cfg().ok) return false;
  if (fs.existsSync(dbPath)) return false;
  try { await ensureBucket(); } catch (e: any) { console.warn('[backup] bucket:', e?.message || e); }
  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const buf = await sbGet('db/monches.db', 120000);
      if (!buf || buf.length < 100) return false;
      const tmp = `${dbPath}.restore-${Date.now()}`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, dbPath);
      for (const suffix of ['-wal', '-shm']) { try { fs.rmSync(`${dbPath}${suffix}`, { force: true }); } catch { /* ignore */ } }
      state.restored_from_cloud = true;
      console.log(`[backup] banco restaurado do Supabase Storage (${Math.round(buf.length / 1024)} KB)`);
      return true;
    } catch (e: any) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
    }
  }
  blocked = true;
  state.ok = false;
  state.last_error = `restauração falhou: ${String(lastErr?.message || lastErr).slice(0, 240)}`;
  console.error('[backup] FALHA ao restaurar o banco da nuvem. O backup automático fica pausado para não sobrescrever a cópia salva:', state.last_error);
  return false;
}

export function markDirty(): void {
  dirty = true;
  rev++;
}

export function snapshotDatabase(): Buffer | null {
  return snapshotFn ? snapshotFn() : null;
}

export async function syncDbNow(snapshot: () => Buffer): Promise<boolean> {
  if (!cfg().ok || blocked || syncing) return false;
  syncing = true;
  try {
    await ensureBucket();
    const startRev = rev;
    const buf = snapshot();
    if (!buf || buf.length < 100) throw new Error('snapshot vazio');
    await sbPut('db/monches.db', buf, 'application/octet-stream');
    if (rev === startRev) dirty = false;
    state.last_sync_at = new Date().toISOString();
    state.ok = true;
    state.last_error = null;
    return true;
  } catch (e: any) {
    state.ok = false;
    state.last_error = String(e?.message || e).slice(0, 300);
    console.error('[backup] falha ao enviar o banco:', state.last_error);
    return false;
  } finally {
    syncing = false;
  }
}

/* ------------------------------- Arquivos enviados ------------------------------- */

export function queueUploadBackup(orgId: string, filename: string, buffer: Buffer, mime: string): void {
  if (!cfg().ok) return;
  sbPut(`uploads/${orgId}/${filename}`, buffer, mime || 'application/octet-stream')
    .catch((e: any) => {
      state.ok = false;
      state.last_error = `arquivo ${filename}: ${String(e?.message || e).slice(0, 200)}`;
      console.error('[backup] falha ao enviar arquivo:', state.last_error);
    });
}

export async function downloadUploadBackup(orgId: string, filename: string): Promise<Buffer | null> {
  if (!cfg().ok) return null;
  try {
    return await sbGet(`uploads/${orgId}/${filename}`, 60000);
  } catch (e: any) {
    console.error('[backup] falha ao baixar arquivo da nuvem:', e?.message || e);
    return null;
  }
}

/* ------------------------------- Sessões do WhatsApp (Baileys) ------------------------------- */

function dirSignature(dir: string): string {
  if (!fs.existsSync(dir)) return '';
  const h = crypto.createHash('sha1');
  let count = 0;
  const walk = (d: string) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else {
        const st = fs.statSync(p);
        h.update(`${path.relative(dir, p)}:${st.size}:${st.mtimeMs};`);
        count++;
      }
    }
  };
  try { walk(dir); } catch { return ''; }
  return count ? h.digest('hex') : '';
}

export async function restoreBaileysIfMissing(authDir: string): Promise<boolean> {
  if (!cfg().ok) return false;
  let hasContent = false;
  try { hasContent = fs.existsSync(authDir) && fs.readdirSync(authDir).length > 0; } catch { /* ignore */ }
  if (hasContent) return false;
  let buf: Buffer | null = null;
  try { buf = await sbGet('baileys.tar.gz', 120000); } catch (e: any) { console.warn('[backup] sessões do Baileys: não foi possível baixar da nuvem:', e?.message || e); return false; }
  if (!buf || buf.length < 50) return false;
  const tmp = path.join(os.tmpdir(), `monches-baileys-restore-${process.pid}-${Date.now()}.tgz`);
  try {
    fs.mkdirSync(path.dirname(authDir), { recursive: true });
    fs.writeFileSync(tmp, buf);
    execFileSync('tar', ['-xzf', tmp, '-C', path.dirname(authDir)], { stdio: 'ignore' });
    console.log('[backup] sessões do WhatsApp (Baileys) restauradas do Supabase Storage');
    return true;
  } catch (e: any) {
    console.warn('[backup] não foi possível restaurar as sessões do Baileys:', e?.message || e);
    return false;
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
  }
}

export async function backupBaileysNow(authDir: string): Promise<void> {
  if (!cfg().ok || blocked || !authDir) return;
  const sig = dirSignature(authDir);
  if (!sig || sig === baileysUploadedSig) return;
  const tmp = path.join(os.tmpdir(), `monches-baileys-up-${process.pid}-${Date.now()}.tgz`);
  try {
    execFileSync('tar', ['-czf', tmp, '-C', path.dirname(authDir), path.basename(authDir)], { stdio: 'ignore' });
    const buf = fs.readFileSync(tmp);
    await sbPut('baileys.tar.gz', buf, 'application/gzip');
    baileysUploadedSig = sig;
  } catch (e: any) {
    console.warn('[backup] falha ao enviar as sessões do Baileys:', e?.message || e);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
  }
}

/* ------------------------------- Agendador ------------------------------- */

export function startBackup(opts: { snapshotDb: () => Buffer; authDir: string }): void {
  snapshotFn = opts.snapshotDb;
  authDirPath = opts.authDir;
  state.configured = cfg().ok;
  if (!cfg().ok) {
    console.log('[backup] Supabase Storage não configurado; os dados ficam apenas no disco local');
    return;
  }
  console.log(`[backup] cópia automática para o Supabase Storage ativa (bucket "${cfg().bucket}")`);
  if (blocked) return;
  // Garante cópia inicial mesmo quando o banco local já existia e não recebeu
  // alterações desde a última inicialização.
  dirty = true;
  rev++;
  timer = setInterval(() => {
    tick++;
    if (dirty && !syncing && snapshotFn) void syncDbNow(snapshotFn);
    // Verifica a sessão a cada 15 s; só compacta/envia quando os arquivos mudam.
    void backupBaileysNow(authDirPath);
  }, 15000);
  timer.unref?.();
}

/** Envia a cópia final antes de desligar o servidor (deploy/reinício). */
export async function flushBackup(): Promise<void> {
  if (timer) { clearInterval(timer); timer = null; }
  if (!cfg().ok || blocked) return;
  try {
    if (snapshotFn) await syncDbNow(snapshotFn);
    await backupBaileysNow(authDirPath);
  } catch { /* ignore */ }
}

export function getBackupState(): BackupState {
  return { ...state, configured: cfg().ok, ok: state.ok && !blocked };
}
