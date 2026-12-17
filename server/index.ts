import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AUTH_DIR, initSchema, run, snapshotDatabase } from './db.js';
import { flushBackup, getBackupState, startBackup } from './backup.js';
import { ApiError, nowIso, subscribeEvents } from './lib.js';
import { requireAuth, seedPlatformAdmin, SESSION_COOKIE } from './auth.js';
import { initWhatsAppManager, shutdownWhatsApp } from './wa-manager.js';
import { registerInboundListener } from './inbound.js';
import { runDueFollowUps } from './automations.js';
import { applyOfficePresetOnBoot } from './office-preset.js';
import { ensureUploadedMedia, isAllowedMime, mimeToType, saveMediaBuffer } from './outbound.js';
import authRoutes from './routes/auth.js';
import conversationRoutes from './routes/conversations.js';
import aiRoutes from './routes/ai.js';
import whatsappRoutes, { webhooksRouter } from './routes/whatsapp.js';
import statsRoutes from './routes/stats.js';
import crmRoutes from './routes/crm.js';
import adminRoutes from './routes/admin.js';
import automationRoutes from './routes/automations.js';
import campaignRoutes from './routes/campaigns.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const isProd = process.env.NODE_ENV === 'production';

initSchema();
seedPlatformAdmin();
applyOfficePresetOnBoot();
registerInboundListener();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isProd) res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: '3mb', verify: (req: any, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));

/* Proteção adicional contra CSRF: valida a origem de requisições que alteram estado. */
app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/webhooks')) return next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  try {
    const originUrl = new URL(origin);
    const host = req.headers.host || '';
    const appHost = process.env.APP_URL ? new URL(process.env.APP_URL).host : '';
    const devOk = !isProd && ['localhost', '127.0.0.1'].includes(originUrl.hostname);
    if (originUrl.host !== host && originUrl.host !== appHost && !devOk) return next(new ApiError(403, 'Origem da requisição não permitida.'));
  } catch { return next(new ApiError(403, 'Origem da requisição inválida.')); }
  next();
});

app.get('/api/health', (_req, res) => res.json({ ok: true, time: nowIso(), backup: getBackupState() }));

/* Webhooks públicos (autenticados por assinatura/verify token) */
app.use('/api/webhooks', webhooksRouter);

/* Rotas autenticadas */
app.use('/api/auth', authRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/automations', automationRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api', statsRoutes);
app.use('/api', crmRoutes);
app.use('/api', adminRoutes);

/* SSE em tempo real */
app.get('/api/events', requireAuth, (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const unsubscribe = subscribeEvents(req.auth!.orgId, req.auth!.user.id, res);
  req.on('close', unsubscribe);
});

/* Upload de mídia para mensagens */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedMime(file.mimetype)) { cb(new ApiError(400, 'Tipo de arquivo não permitido. Envie imagens, vídeos, áudios, PDFs ou documentos comuns.')); return; }
    cb(null, true);
  },
});

app.post('/api/uploads', requireAuth, (req: Request, res: Response, next: NextFunction) => {
  const auth = req.auth!;
  if (!auth.isPlatformAdmin && !auth.permissions.includes('conversations.reply') && !auth.permissions.includes('settings.manage')) {
    return next(new ApiError(403, 'Você não tem permissão para enviar arquivos.'));
  }
  upload.single('file')(req, res, (err: any) => {
    if (err) return next(err);
    try {
      const file = req.file;
      if (!file) throw new ApiError(400, 'Nenhum arquivo recebido.');
      const saved = saveMediaBuffer(auth.orgId, file.buffer, file.mimetype, file.originalname);
      res.status(201).json({ url: saved.url, type: mimeToType(saved.mime), mime: saved.mime, name: file.originalname.slice(0, 160), size: saved.size });
    } catch (e) { next(e); }
  });
});

/* Download e pré-visualização autenticada de arquivos */
app.get('/api/files/:orgId/:filename', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const { orgId, filename } = req.params;
    if (auth.orgId !== orgId && !auth.isPlatformAdmin) throw new ApiError(403, 'Acesso negado a este arquivo.');
    if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) throw new ApiError(400, 'Nome de arquivo inválido.');
    const media = await ensureUploadedMedia(orgId, `/api/files/${orgId}/${filename}`);
    if (!media) throw new ApiError(404, 'Arquivo não encontrado.');
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const download = req.query.download === '1';
    res.setHeader('Content-Type', media.mime);
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Accept-Ranges', 'bytes');
    // Suporte a Range: necessário para tocar áudio e vídeo com busca no navegador.
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : media.buffer.length - 1;
      if (!m) { start = 0; end = media.buffer.length - 1; }
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= media.buffer.length) {
        res.status(416).setHeader('Content-Range', `bytes */${media.buffer.length}`);
        res.end();
        return;
      }
      end = Math.min(end, media.buffer.length - 1);
      const chunk = media.buffer.subarray(start, end + 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${media.buffer.length}`);
      res.setHeader('Content-Length', String(chunk.length));
      res.end(chunk);
      return;
    }
    res.setHeader('Content-Length', String(media.buffer.length));
    res.end(media.buffer);
  } catch (e) { next(e); }
});

/* API 404 */
app.use('/api', (_req, _res, next) => next(new ApiError(404, 'Rota da API não encontrada.')));

/* Frontend compilado */
const distDir = path.join(ROOT, 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
} else {
  app.get('*', (_req, res) => res.status(200).type('text/plain').send('Monches WhatsApp CRM — API em execução. Use o Vite em desenvolvimento (npm run dev) ou compile com npm run build.'));
}

/* Tratamento central de erros */
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  if (err instanceof ApiError) { res.status(err.status).json({ error: err.message }); return; }
  if (err?.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ error: 'O arquivo excede o limite de 25 MB.' }); return; }
  if (err?.type === 'entity.too.large') { res.status(413).json({ error: 'Requisição muito grande.' }); return; }
  if (err?.type === 'entity.parse.failed') { res.status(400).json({ error: 'JSON inválido.' }); return; }
  if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) { res.status(409).json({ error: 'Operação conflita com um registro existente.' }); return; }
  console.error('[erro]', req.method, req.path, err?.stack || err);
  res.status(500).json({ error: 'Erro interno do servidor. Tente novamente.' });
});

const PORT = Number(process.env.PORT || 3000);

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[monches] API e aplicação em http://localhost:${PORT}`);
  console.log(`[monches] IA NVIDIA: ${process.env.NVIDIA_API_KEY ? 'chave de ambiente detectada' : 'configure a chave pela interface'} | SMTP: ${process.env.SMTP_HOST ? 'configurado' : 'não configurado'}`);
  initWhatsAppManager().catch((e) => console.error('[whatsapp] init:', e?.message || e));
});

/* Cópia automática do banco, arquivos e sessões do WhatsApp no Supabase Storage */
startBackup({ snapshotDb: snapshotDatabase, authDir: AUTH_DIR });

const scheduler = setInterval(() => {
  runDueFollowUps().catch((e) => console.error('[follow-up]', e?.message || e));
  try { run('DELETE FROM sessions WHERE expires_at < ?', nowIso()); run('DELETE FROM password_resets WHERE expires_at < ? AND used_at IS NULL', new Date(Date.now() - 86400000).toISOString()); } catch { /* ignore */ }
}, 30000);
scheduler.unref();

async function shutdown() {
  clearInterval(scheduler);
  await Promise.race([flushBackup(), new Promise((r) => setTimeout(r, 6000))]).catch(() => undefined);
  await shutdownWhatsApp().catch(() => undefined);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
