import { Router, type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { get, run } from '../db.js';
import { ApiError, asBool, asString, decryptSecret, emitOrg, encryptSecret, jsonParse, nowIso, onlyDigits, safeEqual, uid } from '../lib.js';
import { audit, requireAuth, requirePerm } from '../auth.js';
import {
  connectInstance, deleteInstance, disconnectInstance, downloadCloudMedia, getInstance, listInstances, publicInstance, type CloudConfig,
} from '../wa-manager.js';
import { ingestInbound } from '../inbound.js';
import { mimeToType } from '../outbound.js';

const router = Router();
router.use(requireAuth);

router.get('/instances', requirePerm('whatsapp.manage'), (req: Request, res: Response) => {
  res.json({ items: listInstances(req.auth!.orgId) });
});

async function verifyCloud(phoneNumberId: string, token: string): Promise<{ phone?: string; name?: string }> {
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${token}` } });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(400, `A API oficial recusou as credenciais: ${data?.error?.message || 'verifique phone_number_id e token.'}`);
    return { phone: data.display_phone_number ? onlyDigits(String(data.display_phone_number)) : undefined, name: data.verified_name || undefined };
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(502, 'Não foi possível validar as credenciais na API oficial do WhatsApp.');
  }
}

router.post('/instances', requirePerm('whatsapp.manage'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const name = asString(req.body?.name).trim().slice(0, 60);
    const provider = asString(req.body?.provider, 'baileys');
    if (!name) throw new ApiError(400, 'Dê um nome para o número (ex.: Atendimento comercial).');
    if (!['baileys', 'cloud'].includes(provider)) throw new ApiError(400, 'Provedor inválido.');
    const id = uid(); const now = nowIso();
    if (provider === 'cloud') {
      const phoneNumberId = asString(req.body?.phone_number_id).trim();
      const token = asString(req.body?.access_token).trim();
      const appSecret = asString(req.body?.app_secret).trim();
      const verifyToken = asString(req.body?.verify_token).trim();
      if (!phoneNumberId || !token || !appSecret || !verifyToken) throw new ApiError(400, 'Informe phone_number_id, token de acesso, App Secret e Verify Token.');
      const info = await verifyCloud(phoneNumberId, token);
      const cfg: CloudConfig = { phone_number_id: phoneNumberId, access_token_enc: encryptSecret(token), app_secret_enc: encryptSecret(appSecret), verify_token_enc: encryptSecret(verifyToken) };
      run(`INSERT INTO whatsapp_instances (id, org_id, name, provider, status, phone_number, display_name, external_id, config, ai_enabled, connected_at, created_at, updated_at)
           VALUES (?, ?, ?, 'cloud', 'connected', ?, ?, ?, ?, 1, ?, ?, ?)`,
      id, auth.orgId, name, info.phone || null, info.name || null, phoneNumberId, JSON.stringify(cfg), now, now, now);
      run('INSERT INTO whatsapp_sessions (id, org_id, instance_id, status, updated_at) VALUES (?, ?, ?, ?, ?)', uid(), auth.orgId, id, 'connected', now);
      audit(auth, 'whatsapp.create_cloud', 'whatsapp_instance', id, { phone_number_id: phoneNumberId });
      res.status(201).json({ instance: publicInstance(id) });
      return;
    }
    run(`INSERT INTO whatsapp_instances (id, org_id, name, provider, status, config, ai_enabled, created_at, updated_at) VALUES (?, ?, ?, 'baileys', 'disconnected', '{}', 1, ?, ?)`,
      id, auth.orgId, name, now, now);
    run('INSERT INTO whatsapp_sessions (id, org_id, instance_id, status, auth_state_path, updated_at) VALUES (?, ?, ?, ?, ?, ?)', uid(), auth.orgId, id, 'disconnected', id, now);
    audit(auth, 'whatsapp.create', 'whatsapp_instance', id, { provider });
    emitOrg(auth.orgId, 'whatsapp_status', publicInstance(id));
    res.status(201).json({ instance: publicInstance(id) });
  } catch (e) { next(e); }
});

router.patch('/instances/:id', requirePerm('whatsapp.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = getInstance(auth.orgId, req.params.id);
    const sets: string[] = []; const params: any[] = [];
    if (typeof req.body?.name === 'string' && req.body.name.trim()) { sets.push('name = ?'); params.push(req.body.name.trim().slice(0, 60)); }
    if ('ai_enabled' in (req.body || {})) { sets.push('ai_enabled = ?'); params.push(asBool(req.body.ai_enabled) ? 1 : 0); }
    if (!sets.length) throw new ApiError(400, 'Nenhuma alteração informada.');
    params.push(nowIso(), row.id);
    run(`UPDATE whatsapp_instances SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...params);
    emitOrg(auth.orgId, 'whatsapp_status', publicInstance(row.id));
    res.json({ instance: publicInstance(row.id) });
  } catch (e) { next(e); }
});

router.post('/instances/:id/connect', requirePerm('whatsapp.manage'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = getInstance(auth.orgId, req.params.id);
    if (row.provider !== 'baileys') throw new ApiError(400, 'Esta instância usa a API oficial e já opera por webhook.');
    await connectInstance(row.id);
    audit(auth, 'whatsapp.connect', 'whatsapp_instance', row.id);
    res.json({ instance: publicInstance(row.id) });
  } catch (e) { next(e); }
});

router.post('/instances/:id/disconnect', requirePerm('whatsapp.manage'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = getInstance(auth.orgId, req.params.id);
    if (row.provider === 'baileys') await disconnectInstance(row.id, true);
    else run("UPDATE whatsapp_instances SET status = 'disconnected', updated_at = ? WHERE id = ?", nowIso(), row.id);
    emitOrg(auth.orgId, 'whatsapp_status', publicInstance(row.id));
    audit(auth, 'whatsapp.disconnect', 'whatsapp_instance', row.id);
    res.json({ instance: publicInstance(row.id) });
  } catch (e) { next(e); }
});

router.delete('/instances/:id', requirePerm('whatsapp.manage'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const row = getInstance(auth.orgId, req.params.id);
    await deleteInstance(row.id);
    audit(auth, 'whatsapp.delete', 'whatsapp_instance', row.id, { name: row.name });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;

/* ------------------------- Webhooks públicos da API oficial ------------------------- */
export const webhooksRouter = Router();

webhooksRouter.get('/whatsapp/:instanceId', (req: Request, res: Response) => {
  const row = get<any>("SELECT * FROM whatsapp_instances WHERE id = ? AND provider = 'cloud'", req.params.instanceId);
  if (!row) { res.sendStatus(404); return; }
  const cfg = jsonParse<CloudConfig>(row.config, {});
  const expected = decryptSecret(cfg.verify_token_enc) || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
  const mode = asString(req.query['hub.mode']);
  const token = asString(req.query['hub.verify_token']);
  const challenge = asString(req.query['hub.challenge']);
  if (mode === 'subscribe' && expected && safeEqual(token, expected)) { res.status(200).send(challenge); return; }
  res.sendStatus(403);
});

webhooksRouter.post('/whatsapp/:instanceId', async (req: Request, res: Response) => {
  const row = get<any>("SELECT * FROM whatsapp_instances WHERE id = ? AND provider = 'cloud'", req.params.instanceId);
  if (!row) { res.sendStatus(404); return; }
  const cfg = jsonParse<CloudConfig>(row.config, {});
  const appSecret = decryptSecret(cfg.app_secret_enc);
  const signature = asString(req.headers['x-hub-signature-256']);
  const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});
  if (!appSecret || !signature.startsWith('sha256=')) { res.sendStatus(403); return; }
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  if (!safeEqual(signature, expected)) { res.sendStatus(403); return; }
  res.sendStatus(200);

  try {
    const body: any = req.body || {};
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        if (cfg.phone_number_id && value.metadata?.phone_number_id && String(value.metadata.phone_number_id) !== String(cfg.phone_number_id)) continue;
        const profiles: Record<string, string> = {};
        for (const c of value.contacts || []) if (c.wa_id) profiles[String(c.wa_id)] = c.profile?.name || '';
        for (const msg of value.messages || []) {
          const from = onlyDigits(String(msg.from || ''));
          if (!from) continue;
          const nowSec = Math.floor(Date.now() / 1000);
          let type = 'text'; let text = ''; let caption: string | null = null; let media: any = null;
          const mediaNode = msg.image || msg.video || msg.audio || msg.document || msg.sticker;
          if (msg.type === 'text') { text = msg.text?.body || ''; }
          else if (msg.type === 'button') { text = msg.button?.text || ''; }
          else if (msg.type === 'interactive') { text = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || ''; }
          else if (mediaNode) {
            type = msg.type === 'sticker' ? 'sticker' : mimeToType(mediaNode.mime_type || 'application/octet-stream');
            caption = mediaNode.caption || null; text = caption || mediaNode.filename || '';
            const downloaded = mediaNode.id ? await downloadCloudMedia(row, mediaNode.id) : null;
            if (downloaded && downloaded.buffer.length <= 25 * 1024 * 1024) {
              media = { buffer: downloaded.buffer, mime: mediaNode.mime_type || downloaded.mime, name: mediaNode.filename || `${type}-${msg.id}`, size: downloaded.buffer.length };
            }
          } else if (msg.type === 'reaction') { continue; }
          else { text = `Mensagem recebida (${msg.type || 'desconhecida'})`; }
          await ingestInbound(row.org_id, row.id, {
            wa_message_id: String(msg.id || uid()), phone: from, push_name: profiles[from] || null, from_me: false,
            type, text, caption, reply_to_wa_id: msg.context?.id || null, media,
            timestamp: msg.timestamp ? Number(msg.timestamp) * 1000 : nowSec * 1000, source: 'cloud',
          }).catch((e) => console.error('[cloud webhook]', e?.message || e));
        }
      }
    }
  } catch (e: any) { console.error('[cloud webhook]', e?.message || e); }
});
