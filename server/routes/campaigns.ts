import { Router, type NextFunction, type Request, type Response } from 'express';
import { all, get, run, tx } from '../db.js';
import { ApiError, asInt, asString, emitOrg, nowIso, uid } from '../lib.js';
import { audit, requireAuth, requirePerm } from '../auth.js';
import { campaignGreeting, listCampaigns, normalizePhone, parseTargets, pauseCampaign, renderTemplate, startCampaign } from '../campaigns.js';
import { generateOutreach } from '../ai.js';
import { ensureUploadedMedia } from '../outbound.js';

const router = Router();
router.use(requireAuth);

router.get('/', requirePerm('conversations.reply'), (req: Request, res: Response) => {
  const auth = req.auth!;
  const instances = all<any>("SELECT id, name, phone_number, display_name, status FROM whatsapp_instances WHERE org_id = ? ORDER BY created_at", auth.orgId);
  res.json({ items: listCampaigns(auth.orgId), instances });
});

router.post('/preview', requirePerm('conversations.reply'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const instructions = asString(req.body?.instructions).trim().slice(0, 4000);
    const template = asString(req.body?.template).trim().slice(0, 2000);
    const name = asString(req.body?.name).trim().slice(0, 100) || null;
    const phone = normalizePhone(asString(req.body?.phone)) || '5551999999999';
    const mode = asString(req.body?.message_mode, 'ai');
    if (mode === 'template') {
      if (!template) throw new ApiError(400, 'Escreva o modelo de mensagem.');
      res.json({ message: renderTemplate(template, { name, phone }) });
      return;
    }
    const message = await generateOutreach(auth.orgId, { name, phone, instructions, template: template || null });
    res.json({ message });
  } catch (e) { next(e); }
});

router.post('/', requirePerm('conversations.reply'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const b = req.body || {};
    const name = asString(b.name).trim().slice(0, 120) || `Disparo ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`;
    const instanceId = asString(b.instance_id);
    const inst = get<any>('SELECT * FROM whatsapp_instances WHERE id = ? AND org_id = ?', instanceId, auth.orgId);
    if (!inst) throw new ApiError(400, 'Selecione um número de WhatsApp válido.');
    const targets = parseTargets(asString(b.numbers_text));
    if (!targets.length) throw new ApiError(400, 'Informe ao menos um número válido (com DDD). Exemplo: João Silva - 5551999999999');
    if (targets.length > 500) throw new ApiError(400, 'Limite de 500 clientes por disparo.');
    const messageMode = b.message_mode === 'template' ? 'template' : 'ai';
    const template = asString(b.template).trim().slice(0, 2000);
    if (messageMode === 'template' && !template) throw new ApiError(400, 'Escreva o modelo de mensagem ou escolha a IA para escrever.');
    const instructions = asString(b.instructions).trim().slice(0, 4000);
    const fallbackTemplate = asString(b.fallback_template).trim().slice(0, 2000);
    const linkText = asString(b.link_text).trim().slice(0, 1000);
    const delayMin = Math.min(600, Math.max(3, asInt(b.delay_min, 10)));
    const delayMax = Math.min(600, Math.max(delayMin, asInt(b.delay_max, 25)));
    const attachments: { url: string; caption?: string; name?: string }[] = [];
    if (Array.isArray(b.attachments)) {
      for (const raw of b.attachments.slice(0, 8)) {
        const url = typeof raw === 'string' ? raw : asString(raw?.url);
        if (!url) continue;
        const media = await ensureUploadedMedia(auth.orgId, url);
        if (!media) throw new ApiError(400, 'Um dos anexos não foi encontrado. Envie o arquivo novamente.');
        attachments.push({ url, caption: typeof raw === 'object' ? asString(raw?.caption).trim().slice(0, 500) : '', name: media.filename });
      }
    }
    const id = uid(); const now = nowIso();
    tx(() => {
      run(`INSERT INTO campaigns (id, org_id, name, instance_id, status, message_mode, template, instructions, fallback_template, attachments, link_text, delay_min, delay_max, total, sent, failed, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
      id, auth.orgId, name, inst.id, messageMode, template || null, instructions || null, fallbackTemplate || null,
      JSON.stringify(attachments), linkText || null, delayMin, delayMax, targets.length, auth.user.id, now, now);
      targets.forEach((t, i) => {
        run(`INSERT INTO campaign_targets (id, org_id, campaign_id, phone, name, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
          uid(), auth.orgId, id, t.phone, t.name, new Date(Date.now() + i).toISOString());
      });
    });
    audit(auth, 'campaign.create', 'campaign', id, { total: targets.length, message_mode: messageMode });
    const autoStart = b.auto_start !== false;
    if (autoStart) {
      if (inst.status !== 'connected') throw new ApiError(409, 'O número selecionado não está conectado. Conecte o WhatsApp e inicie o disparo depois.');
      startCampaign(id);
    }
    res.status(201).json({ campaign: listCampaigns(auth.orgId).find((c) => c.id === id) });
  } catch (e) { next(e); }
});

router.get('/:id', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const campaign = listCampaigns(auth.orgId).find((c) => c.id === req.params.id);
    if (!campaign) throw new ApiError(404, 'Disparo não encontrado.');
    const targets = all<any>('SELECT * FROM campaign_targets WHERE campaign_id = ? AND org_id = ? ORDER BY created_at, rowid', campaign.id, auth.orgId);
    res.json({ campaign, targets });
  } catch (e) { next(e); }
});

router.post('/:id/start', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const campaign = get<any>('SELECT * FROM campaigns WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!campaign) throw new ApiError(404, 'Disparo não encontrado.');
    const inst = get<any>('SELECT * FROM whatsapp_instances WHERE id = ? AND org_id = ?', campaign.instance_id, auth.orgId);
    if (!inst || inst.status !== 'connected') throw new ApiError(409, 'O número de WhatsApp deste disparo não está conectado.');
    const pending = get<any>("SELECT COUNT(*) n FROM campaign_targets WHERE campaign_id = ? AND status = 'pending'", campaign.id)?.n || 0;
    if (!pending) throw new ApiError(409, 'Não há clientes pendentes neste disparo.');
    if (campaign.status === 'done') throw new ApiError(409, 'Este disparo já foi concluído.');
    startCampaign(campaign.id);
    emitOrg(auth.orgId, 'campaign_update', { campaign_id: campaign.id });
    res.json({ ok: true, campaign: listCampaigns(auth.orgId).find((c) => c.id === campaign.id) });
  } catch (e) { next(e); }
});

router.post('/:id/pause', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const campaign = get<any>('SELECT * FROM campaigns WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!campaign) throw new ApiError(404, 'Disparo não encontrado.');
    pauseCampaign(campaign.id);
    emitOrg(auth.orgId, 'campaign_update', { campaign_id: campaign.id });
    res.json({ ok: true, campaign: listCampaigns(auth.orgId).find((c) => c.id === campaign.id) });
  } catch (e) { next(e); }
});

router.delete('/:id', requirePerm('conversations.reply'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const campaign = get<any>('SELECT * FROM campaigns WHERE id = ? AND org_id = ?', req.params.id, auth.orgId);
    if (!campaign) throw new ApiError(404, 'Disparo não encontrado.');
    if (campaign.status === 'running') throw new ApiError(409, 'Pause o disparo antes de excluir.');
    run('DELETE FROM campaigns WHERE id = ? AND org_id = ?', campaign.id, auth.orgId);
    audit(auth, 'campaign.delete', 'campaign', campaign.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
