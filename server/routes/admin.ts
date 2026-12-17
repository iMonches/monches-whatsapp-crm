import { Router, type NextFunction, type Request, type Response } from 'express';
import { all, get, run } from '../db.js';
import {
  ApiError, appUrl, asBool, asString, isEmail, jsonParse, nowIso, randomToken, sendMail, smtpConfigured, uid,
} from '../lib.js';
import {
  ALL_PERMISSIONS, PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS, audit, checkPasswordPolicy, createOrganization, effectivePermissions,
  hashInviteToken, hashPassword, newInviteToken, notify, randomPassword, requireAnyPerm, requireAuth, requirePerm, requirePlatformAdmin,
} from '../auth.js';
import { getSetting, setSetting, WEEKDAYS } from '../hours.js';

const router = Router();
router.use(requireAuth);

/* ------------------------------- Operadores ------------------------------- */
router.get('/permissions', (req: Request, res: Response) => {
  res.json({
    permissions: PERMISSIONS, roles: Object.entries(ROLE_LABELS).map(([key, name]) => ({ key, name, permissions: ROLE_PERMISSIONS[key] })),
  });
});

function safeOperator(m: any) {
  const online = m.last_seen_at && m.last_seen_at >= new Date(Date.now() - 5 * 60000).toISOString();
  return {
    id: m.id, user_id: m.user_id, name: m.name, username: m.username, email: m.email, role: m.role, role_label: ROLE_LABELS[m.role] || m.role,
    status: m.status, permissions: effectivePermissions(m.role, jsonParse(m.permissions, {})), permission_overrides: jsonParse(m.permissions, {}),
    is_platform_admin: Boolean(m.is_platform_admin), created_at: m.created_at, last_login_at: m.last_login_at, online: Boolean(online),
  };
}

router.get('/operators/options', requireAuth, (req: Request, res: Response) => {
  const auth = req.auth!;
  const items = all<any>(`SELECT u.id, u.name, m.role FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.status = 'active' ORDER BY u.name`, auth.orgId);
  res.json({ items });
});

router.get('/operators', requirePerm('operators.manage'), (req: Request, res: Response) => {
  const auth = req.auth!;
  const rows = all<any>(`SELECT m.*, u.name, u.username, u.email, u.is_platform_admin, u.last_login_at,
      (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at
    FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY m.created_at`, auth.orgId);
  const invitations = all<any>("SELECT id, email, name, role, created_at, expires_at FROM invitations WHERE org_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC", auth.orgId, nowIso());
  res.json({
    items: rows.map(safeOperator), invitations: invitations.map((i) => ({ ...i, role_label: ROLE_LABELS[i.role] || i.role })),
    can_manage_owners: auth.isPlatformAdmin, smtp_configured: smtpConfigured(),
  });
});

function uniqueUsername(email: string): string {
  const base = email.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase() || 'user';
  let username = base; let i = 1;
  while (get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', username)) { i++; username = `${base}${i}`; }
  return username;
}

function parseOverrides(input: any): string {
  if (!input || typeof input !== 'object') return '{}';
  const out: Record<string, boolean> = {};
  for (const k of ALL_PERMISSIONS) if (k in input) out[k] = Boolean(input[k]);
  return JSON.stringify(out);
}

router.post('/operators', requirePerm('operators.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const name = asString(req.body?.name).trim();
    const email = asString(req.body?.email).trim().toLowerCase();
    const role = asString(req.body?.role, 'operator');
    if (name.length < 2) throw new ApiError(400, 'Informe o nome do operador.');
    if (!isEmail(email)) throw new ApiError(400, 'Informe um e-mail válido.');
    if (!['owner', 'admin', 'supervisor', 'operator'].includes(role)) throw new ApiError(400, 'Perfil de acesso inválido.');
    if (role === 'owner' && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode criar outro administrador principal.');
    if (!auth.isPlatformAdmin && role === 'admin' && !auth.permissions.includes('operators.manage')) throw new ApiError(403, 'Sem permissão.');
    if (get('SELECT id FROM users WHERE email = ? COLLATE NOCASE', email)) throw new ApiError(409, 'Já existe uma conta com este e-mail. Use um convite para adicioná-la a esta empresa.');
    let username = asString(req.body?.username).trim().toLowerCase();
    if (username) {
      if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new ApiError(400, 'Nome de usuário inválido. Use 3 a 30 caracteres (letras, números, ponto, hífen ou sublinhado).');
      if (get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', username)) throw new ApiError(409, 'Nome de usuário já está em uso.');
    } else username = uniqueUsername(email);
    let password = asString(req.body?.password);
    let generated: string | null = null;
    if (!password) { generated = randomPassword() + 'a1'; password = generated; }
    const policy = checkPasswordPolicy(password);
    if (policy) throw new ApiError(400, policy);
    const userId = uid(); const memberId = uid(); const now = nowIso();
    const overrides = parseOverrides(req.body?.permissions);
    run('INSERT INTO users (id, name, username, email, password_hash, is_platform_admin, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
      userId, name.slice(0, 120), username, email, hashPassword(password), generated ? 1 : 0, now);
    run('INSERT INTO organization_members (id, org_id, user_id, role, permissions, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      memberId, auth.orgId, userId, role, overrides, 'active', now, now);
    audit(auth, 'operator.create', 'user', userId, { role, email, generated_password: Boolean(generated) });
    notify(auth.orgId, 'system', 'Novo operador criado', `${auth.user.name} criou o acesso de ${name} (${ROLE_LABELS[role]}).`, '/operadores');
    const row = get<any>(`SELECT m.*, u.name, u.username, u.email, u.is_platform_admin, u.last_login_at, NULL AS last_seen_at FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.id = ?`, memberId);
    res.status(201).json({ operator: safeOperator(row), temporary_password: generated, username });
  } catch (e) { next(e); }
});

function targetMember(orgId: string, memberId: string) {
  const row = get<any>(`SELECT m.*, u.name, u.username, u.email, u.is_platform_admin FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.org_id = ?`, memberId, orgId);
  if (!row) throw new ApiError(404, 'Operador não encontrado nesta empresa.');
  return row;
}

router.patch('/operators/:id', requirePerm('operators.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const target = targetMember(auth.orgId, req.params.id);
    if (target.is_platform_admin && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode alterar a conta dele.');
    if (target.role === 'owner' && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode alterar outro administrador principal.');
    if (target.user_id === auth.user.id && req.body?.status === 'inactive') throw new ApiError(400, 'Você não pode desativar sua própria conta.');
    if (target.user_id === auth.user.id && req.body?.role && req.body.role !== target.role) throw new ApiError(400, 'Você não pode alterar seu próprio perfil de acesso.');
    const role = typeof req.body?.role === 'string' ? req.body.role : target.role;
    if (!['owner', 'admin', 'supervisor', 'operator'].includes(role)) throw new ApiError(400, 'Perfil inválido.');
    if (role === 'owner' && target.role !== 'owner' && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode promover outro administrador principal.');
    if (role === 'owner' && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode definir este perfil.');
    const status = req.body?.status === 'inactive' ? 'inactive' : req.body?.status === 'active' ? 'active' : target.status;
    if (target.role === 'owner' && status === 'inactive' && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode desativar um administrador principal.');
    const overrides = 'permissions' in (req.body || {}) ? parseOverrides(req.body.permissions) : target.permissions;
    run('UPDATE organization_members SET role = ?, permissions = ?, status = ?, updated_at = ? WHERE id = ? AND org_id = ?', role, overrides, status, nowIso(), target.id, auth.orgId);
    if (status === 'inactive' || role !== target.role) {
      if (!(target.user_id === auth.user.id && status === 'active')) run('DELETE FROM sessions WHERE user_id = ? AND active_org_id = ?', target.user_id, auth.orgId);
    }
    audit(auth, 'operator.update', 'user', target.user_id, { role, status, permissions_changed: 'permissions' in (req.body || {}) });
    res.json({ operator: safeOperator({ ...target, role, permissions: overrides, status, last_seen_at: null }) });
  } catch (e) { next(e); }
});

router.post('/operators/:id/reset-password', requirePerm('operators.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const target = targetMember(auth.orgId, req.params.id);
    if (target.is_platform_admin && target.user_id !== auth.user.id) throw new ApiError(403, 'Somente o próprio administrador principal pode redefinir a senha dele.');
    if (target.role === 'owner' && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode redefinir a senha de outro administrador principal.');
    const temp = randomPassword() + 'a1';
    run('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', hashPassword(temp), target.user_id);
    run('DELETE FROM sessions WHERE user_id = ?', target.user_id);
    audit(auth, 'operator.reset_password', 'user', target.user_id);
    res.json({ temporary_password: temp });
  } catch (e) { next(e); }
});

router.delete('/operators/:id', requirePerm('operators.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const target = targetMember(auth.orgId, req.params.id);
    if (target.user_id === auth.user.id) throw new ApiError(400, 'Você não pode remover seu próprio acesso.');
    if (target.is_platform_admin && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode remover outro administrador principal.');
    if (target.role === 'owner' && !auth.isPlatformAdmin) throw new ApiError(403, 'Somente o administrador principal pode remover outro administrador principal.');
    run('DELETE FROM organization_members WHERE id = ? AND org_id = ?', target.id, auth.orgId);
    run('DELETE FROM sessions WHERE user_id = ? AND active_org_id = ?', target.user_id, auth.orgId);
    let removedAccount = false;
    if (!target.is_platform_admin) {
      const remaining = get<any>('SELECT COUNT(*) n FROM organization_members WHERE user_id = ?', target.user_id);
      if (!remaining || remaining.n === 0) { run('DELETE FROM users WHERE id = ?', target.user_id); removedAccount = true; }
    }
    audit(auth, 'operator.remove', 'user', target.user_id, { removed_account: removedAccount });
    res.json({ ok: true, removed_account: removedAccount });
  } catch (e) { next(e); }
});

/* ------------------------------- Convites ------------------------------- */
router.get('/invitations', requirePerm('operators.manage'), (req: Request, res: Response) => {
  const items = all<any>('SELECT id, email, name, role, created_at, expires_at, accepted_at FROM invitations WHERE org_id = ? ORDER BY created_at DESC LIMIT 50', req.auth!.orgId);
  res.json({ items: items.map((i) => ({ ...i, role_label: ROLE_LABELS[i.role] || i.role })) });
});

router.post('/invitations', requirePerm('operators.manage'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const email = asString(req.body?.email).trim().toLowerCase();
    const name = asString(req.body?.name).trim().slice(0, 120);
    const role = asString(req.body?.role, 'operator');
    if (!isEmail(email)) throw new ApiError(400, 'Informe um e-mail válido.');
    if (!['admin', 'supervisor', 'operator'].includes(role)) throw new ApiError(400, 'Perfil inválido para convite.');
    if (role === 'admin' && !auth.isPlatformAdmin && !auth.permissions.includes('operators.manage')) throw new ApiError(403, 'Sem permissão.');
    const existingUser = get<any>('SELECT id FROM users WHERE email = ? COLLATE NOCASE', email);
    if (existingUser && get("SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = 'active'", auth.orgId, existingUser.id)) throw new ApiError(409, 'Esta pessoa já participa da empresa.');
    const { raw, hash } = newInviteToken();
    const id = uid(); const now = nowIso();
    const overrides = parseOverrides(req.body?.permissions);
    run('DELETE FROM invitations WHERE org_id = ? AND email = ? COLLATE NOCASE AND accepted_at IS NULL', auth.orgId, email);
    run('INSERT INTO invitations (id, org_id, email, name, role, permissions, token_hash, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, auth.orgId, email, name || null, role, overrides, hash, new Date(Date.now() + 7 * 86400000).toISOString(), auth.user.id, now);
    const inviteUrl = `${appUrl()}/convite?token=${encodeURIComponent(raw)}`;
    const mail = await sendMail(email, `Convite para ${auth.org.name} — Monches WhatsApp CRM`,
      `<p>Olá${name ? ', ' + name : ''}.</p><p>${auth.user.name} convidou você para atuar como ${ROLE_LABELS[role]} em <b>${auth.org.name}</b>.</p><p><a href="${inviteUrl}">Aceitar convite</a>. O link vale por 7 dias.</p>`,
      `Aceite o convite para ${auth.org.name}: ${inviteUrl} (válido por 7 dias).`);
    audit(auth, 'invite.create', 'invitation', id, { email, role, email_sent: mail.sent });
    res.status(201).json({ invitation: { id, email, name, role, expires_at: new Date(Date.now() + 7 * 86400000).toISOString() }, invite_url: inviteUrl, email_sent: mail.sent });
  } catch (e) { next(e); }
});

router.delete('/invitations/:id', requirePerm('operators.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    if (auth.user.id) { /* mantém auditoria */ }
    const r = run('DELETE FROM invitations WHERE id = ? AND org_id = ? AND accepted_at IS NULL', req.params.id, auth.orgId);
    if (!r.changes) throw new ApiError(404, 'Convite não encontrado ou já aceito.');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ------------------------------- Auditoria ------------------------------- */
router.get('/audit-logs', requirePerm('operators.manage'), (req: Request, res: Response) => {
  const auth = req.auth!;
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const items = all<any>(`SELECT a.*, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.org_id = ? ORDER BY a.created_at DESC LIMIT ?`, auth.orgId, limit).map((a) => ({ ...a, detail: jsonParse(a.detail, null) }));
  res.json({ items });
});

/* ------------------------------- Empresas (administrador principal) ------------------------------- */
router.get('/orgs', requireAuth, (req: Request, res: Response) => {
  const auth = req.auth!;
  if (auth.isPlatformAdmin) {
    const items = all<any>(`SELECT o.*,
        (SELECT COUNT(*) FROM organization_members m WHERE m.org_id = o.id AND m.status = 'active') AS members,
        (SELECT COUNT(*) FROM conversations c WHERE c.org_id = o.id) AS conversations,
        (SELECT COUNT(*) FROM contacts c WHERE c.org_id = o.id) AS contacts,
        (SELECT COUNT(*) FROM whatsapp_instances w WHERE w.org_id = o.id) AS instances
      FROM organizations o ORDER BY o.created_at`);
    res.json({ items });
  } else {
    res.json({ items: all<any>(`SELECT o.id, o.name, o.slug, o.status, o.plan, o.created_at FROM organizations o JOIN organization_members m ON m.org_id = o.id WHERE m.user_id = ? AND m.status = 'active'`, auth.user.id) });
  }
});

router.post('/orgs', requireAuth, (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    if (!auth.isPlatformAdmin && auth.role !== 'owner') throw new ApiError(403, 'Apenas administradores principais podem criar empresas.');
    const name = asString(req.body?.name).trim();
    if (name.length < 2) throw new ApiError(400, 'Informe o nome da empresa.');
    const ownerEmail = asString(req.body?.owner_email).trim().toLowerCase();
    const ownerName = asString(req.body?.owner_name).trim();
    let ownerUsername = asString(req.body?.owner_username).trim().toLowerCase();
    let ownerPassword = asString(req.body?.owner_password);
    let ownerId: string | undefined;
    let generated: string | null = null;
    let createdOwner: any = null;
    if (ownerEmail) {
      if (!isEmail(ownerEmail)) throw new ApiError(400, 'Informe um e-mail válido para o responsável.');
      const existing = get<any>('SELECT id, name, username, email FROM users WHERE email = ? COLLATE NOCASE', ownerEmail);
      if (existing) {
        ownerId = existing.id;
      } else {
        if (ownerName.length < 2) throw new ApiError(400, 'Informe o nome completo do responsável pelo novo acesso.');
        if (ownerUsername) {
          if (!/^[a-z0-9._-]{3,30}$/.test(ownerUsername)) throw new ApiError(400, 'Nome de usuário inválido. Use 3 a 30 caracteres (letras, números, ponto, hífen ou sublinhado).');
          if (get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', ownerUsername)) throw new ApiError(409, 'Nome de usuário já está em uso.');
        } else ownerUsername = uniqueUsername(ownerEmail);
        if (!ownerPassword) { generated = randomPassword() + 'a1'; ownerPassword = generated; }
        const policy = checkPasswordPolicy(ownerPassword);
        if (policy) throw new ApiError(400, policy);
        const userId = uid(); const now = nowIso();
        run('INSERT INTO users (id, name, username, email, password_hash, is_platform_admin, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
          userId, ownerName.slice(0, 120), ownerUsername, ownerEmail, hashPassword(ownerPassword), generated ? 1 : 0, now);
        ownerId = userId;
        createdOwner = { name: ownerName.slice(0, 120), email: ownerEmail, username: ownerUsername, temporary_password: generated };
      }
    } else if (!auth.isPlatformAdmin) {
      ownerId = auth.user.id;
    }
    const orgId = createOrganization(name, ownerId);
    audit({ orgId, userId: auth.user.id, ip: auth.ip }, 'organization.create', 'organization', orgId, { name, owner_email: ownerEmail || null, new_owner_account: Boolean(createdOwner) });
    res.status(201).json({ organization: get('SELECT * FROM organizations WHERE id = ?', orgId), owner: createdOwner });
  } catch (e) { next(e); }
});

router.patch('/orgs/:id', requireAuth, (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    if (!auth.isPlatformAdmin) {
      const member = get<any>("SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND role = 'owner' AND status = 'active'", req.params.id, auth.user.id);
      if (!member) throw new ApiError(404, 'Empresa não encontrada.');
    }
    const org = get<any>('SELECT * FROM organizations WHERE id = ?', req.params.id);
    if (!org) throw new ApiError(404, 'Empresa não encontrada.');
    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 120) : org.name;
    const status = req.body?.status === 'suspended' ? 'suspended' : req.body?.status === 'active' ? 'active' : org.status;
    if (status === 'suspended' && org.id === auth.orgId) throw new ApiError(400, 'Não é possível suspender a empresa em uso por você.');
    run('UPDATE organizations SET name = ?, status = ?, updated_at = ? WHERE id = ?', name, status, nowIso(), org.id);
    if (status === 'suspended') run('DELETE FROM sessions WHERE active_org_id = ?', org.id);
    audit({ orgId: org.id, userId: auth.user.id, ip: auth.ip }, 'organization.update', 'organization', org.id, { name, status });
    res.json({ organization: get('SELECT * FROM organizations WHERE id = ?', org.id) });
  } catch (e) { next(e); }
});

/* ------------------------------- Configurações ------------------------------- */
router.get('/settings', requirePerm('settings.manage'), (req: Request, res: Response) => {
  const auth = req.auth!;
  const org = get<any>('SELECT id, name, slug, status, plan, created_at FROM organizations WHERE id = ?', auth.orgId);
  const hours = all<any>('SELECT * FROM business_hours WHERE org_id = ? ORDER BY day_of_week', auth.orgId);
  const holidays = all<any>('SELECT * FROM holidays WHERE org_id = ? ORDER BY date', auth.orgId);
  const quickReplies = all<any>('SELECT * FROM quick_replies WHERE org_id = ? ORDER BY shortcut', auth.orgId);
  res.json({
    organization: org, timezone: getSetting(auth.orgId, 'timezone', 'America/Sao_Paulo'),
    out_of_hours_message: getSetting(auth.orgId, 'out_of_hours_message', ''),
    business_hours: hours, holidays, quick_replies: quickReplies,
    weekday_labels: WEEKDAYS, smtp_configured: smtpConfigured(), app_url: appUrl(),
    ai: (() => {
      const a = get<any>('SELECT name, model, is_active, auto_reply_enabled, api_key_enc FROM ai_agents WHERE org_id = ?', auth.orgId);
      return a ? { name: a.name, model: a.model, active: Boolean(a.is_active), auto_reply_enabled: Boolean(a.auto_reply_enabled), has_key: Boolean(a.api_key_enc) || Boolean(process.env.NVIDIA_API_KEY), key_source: a.api_key_enc ? 'database' : (process.env.NVIDIA_API_KEY ? 'environment' : null) } : null;
    })(),
    whatsapp: all<any>('SELECT id, name, provider, status, phone_number, display_name FROM whatsapp_instances WHERE org_id = ? ORDER BY created_at', auth.orgId),
    counts: {
      whatsapp: get<any>('SELECT COUNT(*) n FROM whatsapp_instances WHERE org_id = ?', auth.orgId)?.n || 0,
      operators: get<any>("SELECT COUNT(*) n FROM organization_members WHERE org_id = ? AND status = 'active'", auth.orgId)?.n || 0,
      categories: get<any>('SELECT COUNT(*) n FROM conversation_categories WHERE org_id = ?', auth.orgId)?.n || 0,
      automations: get<any>('SELECT COUNT(*) n FROM automations WHERE org_id = ?', auth.orgId)?.n || 0,
    },
  });
});

router.patch('/settings/company', requirePerm('settings.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const name = asString(req.body?.name).trim();
    if (name.length < 2) throw new ApiError(400, 'Informe o nome da empresa.');
    run('UPDATE organizations SET name = ?, updated_at = ? WHERE id = ?', name.slice(0, 120), nowIso(), auth.orgId);
    audit(auth, 'settings.company', 'organization', auth.orgId, { name });
    res.json({ ok: true, name });
  } catch (e) { next(e); }
});

router.put('/settings/general', requirePerm('settings.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    if (typeof req.body?.timezone === 'string') {
      const tz = req.body.timezone.trim();
      try { new Intl.DateTimeFormat('pt-BR', { timeZone: tz }); } catch { throw new ApiError(400, 'Fuso horário inválido. Use o formato IANA, por exemplo America/Sao_Paulo.'); }
      setSetting(auth.orgId, 'timezone', tz);
    }
    if (typeof req.body?.out_of_hours_message === 'string') setSetting(auth.orgId, 'out_of_hours_message', req.body.out_of_hours_message.trim().slice(0, 1200));
    audit(auth, 'settings.general', 'organization', auth.orgId);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
router.put('/business-hours', requirePerm('settings.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const input = Array.isArray(req.body?.hours) ? req.body.hours : null;
    if (!input || input.length !== 7) throw new ApiError(400, 'Envie os sete dias da semana.');
    const seen = new Set<number>();
    const rows: any[] = [];
    for (const h of input) {
      const day = Number(h.day_of_week);
      if (!Number.isInteger(day) || day < 0 || day > 6 || seen.has(day)) throw new ApiError(400, 'Dia da semana inválido ou duplicado.');
      seen.add(day);
      const isOpen = h.is_open ? 1 : 0;
      const open = asString(h.open_time, '08:00'); const close = asString(h.close_time, '18:00');
      if (!TIME_RE.test(open) || !TIME_RE.test(close)) throw new ApiError(400, 'Horários devem estar no formato HH:MM.');
      if (close <= open) throw new ApiError(400, `O horário de fechamento deve ser posterior à abertura (dia ${day}).`);
      let bs: string | null = asString(h.break_start).trim() || null; let be: string | null = asString(h.break_end).trim() || null;
      if (bs || be) {
        if (!bs || !be || !TIME_RE.test(bs) || !TIME_RE.test(be)) throw new ApiError(400, 'Preencha início e fim do intervalo no formato HH:MM, ou deixe ambos vazios.');
        if (be <= bs || bs < open || be > close) throw new ApiError(400, 'O intervalo deve ficar dentro do horário de funcionamento.');
      }
      rows.push({ day, isOpen, open, close, bs, be });
    }
    for (const r of rows) {
      const existing = get<any>('SELECT id FROM business_hours WHERE org_id = ? AND day_of_week = ?', auth.orgId, r.day);
      if (existing) run('UPDATE business_hours SET is_open = ?, open_time = ?, close_time = ?, break_start = ?, break_end = ? WHERE id = ?', r.isOpen, r.open, r.close, r.bs, r.be, existing.id);
      else run('INSERT INTO business_hours (id, org_id, day_of_week, is_open, open_time, close_time, break_start, break_end) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', uid(), auth.orgId, r.day, r.isOpen, r.open, r.close, r.bs, r.be);
    }
    audit(auth, 'settings.business_hours', 'organization', auth.orgId);
    res.json({ business_hours: all<any>('SELECT * FROM business_hours WHERE org_id = ? ORDER BY day_of_week', auth.orgId) });
  } catch (e) { next(e); }
});

router.post('/holidays', requirePerm('settings.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const date = asString(req.body?.date); const name = asString(req.body?.name).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(date + 'T12:00:00Z').getTime())) throw new ApiError(400, 'Data inválida.');
    if (name.length < 2) throw new ApiError(400, 'Informe o nome do feriado.');
    if (get('SELECT id FROM holidays WHERE org_id = ? AND date = ?', auth.orgId, date)) throw new ApiError(409, 'Já existe um feriado cadastrado nesta data.');
    const id = uid();
    run('INSERT INTO holidays (id, org_id, date, name) VALUES (?, ?, ?, ?)', id, auth.orgId, date, name.slice(0, 80));
    audit(auth, 'settings.holiday.create', 'holiday', id, { date, name });
    res.status(201).json({ holiday: get('SELECT * FROM holidays WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.delete('/holidays/:id', requirePerm('settings.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const r = run('DELETE FROM holidays WHERE id = ? AND org_id = ?', req.params.id, req.auth!.orgId);
    if (!r.changes) throw new ApiError(404, 'Feriado não encontrado.');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/quick-replies', requirePerm('settings.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const shortcut = asString(req.body?.shortcut).trim().toLowerCase().replace(/^\/+/, '').slice(0, 30);
    const content = asString(req.body?.content).trim().slice(0, 2000);
    if (!/^[a-z0-9._-]{2,30}$/.test(shortcut)) throw new ApiError(400, 'Atalho inválido. Use 2 a 30 caracteres (letras, números, ponto, hífen ou sublinhado).');
    if (!content) throw new ApiError(400, 'Escreva o conteúdo da resposta rápida.');
    if (get('SELECT id FROM quick_replies WHERE org_id = ? AND shortcut = ?', auth.orgId, shortcut)) throw new ApiError(409, 'Já existe uma resposta rápida com este atalho.');
    const id = uid();
    run('INSERT INTO quick_replies (id, org_id, shortcut, content, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, auth.orgId, shortcut, content, auth.user.id, nowIso());
    res.status(201).json({ quick_reply: get('SELECT * FROM quick_replies WHERE id = ?', id) });
  } catch (e) { next(e); }
});

router.delete('/quick-replies/:id', requirePerm('settings.manage'), (req: Request, res: Response, next: NextFunction) => {
  try {
    const r = run('DELETE FROM quick_replies WHERE id = ? AND org_id = ?', req.params.id, req.auth!.orgId);
    if (!r.changes) throw new ApiError(404, 'Resposta rápida não encontrada.');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ------------------------------- Perfil, notificações ------------------------------- */
router.patch('/profile', requireAuth, (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const name = asString(req.body?.name).trim();
    if (name.length < 2) throw new ApiError(400, 'Informe seu nome.');
    run('UPDATE users SET name = ? WHERE id = ?', name.slice(0, 120), auth.user.id);
    res.json({ ok: true, name });
  } catch (e) { next(e); }
});

router.get('/notifications', requireAuth, (req: Request, res: Response) => {
  const auth = req.auth!;
  const items = all<any>('SELECT * FROM notifications WHERE org_id = ? AND (user_id IS NULL OR user_id = ?) ORDER BY created_at DESC LIMIT 60', auth.orgId, auth.user.id);
  const unread = get<any>('SELECT COUNT(*) n FROM notifications WHERE org_id = ? AND (user_id IS NULL OR user_id = ?) AND read_at IS NULL', auth.orgId, auth.user.id);
  res.json({ items, unread: unread?.n || 0 });
});

router.post('/notifications/read-all', requireAuth, (req: Request, res: Response) => {
  const auth = req.auth!;
  run('UPDATE notifications SET read_at = ? WHERE org_id = ? AND (user_id IS NULL OR user_id = ?) AND read_at IS NULL', nowIso(), auth.orgId, auth.user.id);
  res.json({ ok: true });
});

router.post('/notifications/:id/read', requireAuth, (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const r = run('UPDATE notifications SET read_at = ? WHERE id = ? AND org_id = ? AND (user_id IS NULL OR user_id = ?) AND read_at IS NULL', nowIso(), req.params.id, auth.orgId, auth.user.id);
    if (!r.changes) {
      const exists = get('SELECT id FROM notifications WHERE id = ? AND org_id = ? AND (user_id IS NULL OR user_id = ?)', req.params.id, auth.orgId, auth.user.id);
      if (!exists) throw new ApiError(404, 'Notificação não encontrada.');
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
