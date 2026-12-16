import { Router, type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { all, get, run, tx } from '../db.js';
import {
  ApiError, appUrl, asString, isEmail, nowIso, randomToken, sendMail, smtpConfigured, uid,
} from '../lib.js';
import {
  ALL_PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS, SESSION_COOKIE, audit, checkPasswordPolicy, clearSessionCookie, createOrganization,
  createSession, effectivePermissions, hashInviteToken, hashPassword, hashResetToken, newResetToken, requireAuth, seedOrgDefaults, setSessionCookie,
} from '../auth.js';
import { hmac } from '../lib.js';

const router = Router();

/* Rate limit simples em memória para login */
const attempts = new Map<string, { count: number; resetAt: number; blockedUntil: number }>();
function loginKey(req: Request, login: string) { return `${req.ip || 'ip'}:${login.trim().toLowerCase()}`; }
function checkLoginAllowed(key: string) {
  const a = attempts.get(key);
  if (!a) return;
  if (a.blockedUntil > Date.now()) throw new ApiError(429, 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.');
  if (a.resetAt < Date.now()) attempts.delete(key);
}
function registerLoginFailure(key: string) {
  const now = Date.now();
  let a = attempts.get(key);
  if (!a || a.resetAt < now) a = { count: 0, resetAt: now + 10 * 60000, blockedUntil: 0 };
  a.count += 1;
  if (a.count >= 5) { a.blockedUntil = now + 15 * 60000; a.count = 0; a.resetAt = now + 10 * 60000; }
  attempts.set(key, a);
}
setInterval(() => { const now = Date.now(); for (const [k, v] of attempts) if (v.resetAt < now && v.blockedUntil < now) attempts.delete(k); }, 60000).unref();

function organizationsFor(user: any) {
  if (user.is_platform_admin) {
    return all<any>(`SELECT o.id, o.name, o.slug, o.status, o.plan, COALESCE(m.role, 'owner') AS role
      FROM organizations o LEFT JOIN organization_members m ON m.org_id = o.id AND m.user_id = ? ORDER BY o.created_at`, user.id)
      .map((o) => ({ ...o, role_label: ROLE_LABELS[o.role] || o.role }));
  }
  return all<any>(`SELECT o.id, o.name, o.slug, o.status, o.plan, m.role FROM organization_members m JOIN organizations o ON o.id = m.org_id
    WHERE m.user_id = ? AND m.status = 'active' AND o.status = 'active' ORDER BY m.created_at`, user.id)
    .map((o) => ({ ...o, role_label: ROLE_LABELS[o.role] || o.role }));
}

function publicUser(user: any, orgs: any[]) {
  return {
    id: user.id, name: user.name, username: user.username, email: user.email, is_platform_admin: Boolean(user.is_platform_admin),
    must_change_password: Boolean(user.must_change_password), organizations: orgs,
  };
}

function pickActiveOrg(user: any, orgs: any[]): string | null {
  if (!orgs.length) return null;
  return orgs.find((o) => o.status === 'active')?.id ?? (user.is_platform_admin ? orgs[0].id : null);
}

router.post('/login', (req: Request, res: Response, next: NextFunction) => {
  try {
    const login = asString(req.body?.login).trim();
    const password = asString(req.body?.password);
    if (!login || !password) throw new ApiError(400, 'Informe usuário/e-mail e senha.');
    const key = loginKey(req, login);
    checkLoginAllowed(key);
    const user = get<any>('SELECT * FROM users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE', login, login);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      registerLoginFailure(key);
      throw new ApiError(401, 'Usuário ou senha inválidos.');
    }
    const orgs = organizationsFor(user);
    const activeOrg = pickActiveOrg(user, orgs);
    if (!activeOrg) throw new ApiError(403, 'Sua conta está suspensa ou não possui uma empresa ativa. Fale com o administrador.');
    attempts.delete(key);
    const session = createSession(user.id, activeOrg, req);
    setSessionCookie(res, session.token);
    run('UPDATE users SET last_login_at = ? WHERE id = ?', nowIso(), user.id);
    audit({ orgId: activeOrg, userId: user.id, ip: req.ip }, 'auth.login', 'user', user.id);
    const active = orgs.find((o) => o.id === activeOrg)!;
    res.json({ user: publicUser(user, orgs), active_org: active, role: active.role });
  } catch (e) { next(e); }
});

router.post('/register', (req: Request, res: Response, next: NextFunction) => {
  try {
    throw new ApiError(403, 'Cadastro público desativado. Peça um convite ao administrador para acessar a plataforma.');
  } catch (e) { next(e); }
});

router.post('/logout', (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) {
      const session = get<any>('SELECT id, user_id, active_org_id FROM sessions WHERE token_hash = ?', hmac(token));
      if (session) {
        run('DELETE FROM sessions WHERE id = ?', session.id);
        audit({ orgId: session.active_org_id, userId: session.user_id, ip: req.ip }, 'auth.logout', 'user', session.user_id);
      }
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/me', requireAuth, (req: Request, res: Response) => {
  const auth = req.auth!;
  const user = get<any>('SELECT * FROM users WHERE id = ?', auth.user.id);
  const orgs = organizationsFor(user);
  const active = orgs.find((o) => o.id === auth.orgId);
  res.json({
    user: publicUser(user, orgs), active_org: active, role: auth.role, permissions: auth.permissions,
    smtp_configured: smtpConfigured(), server_time: nowIso(),
  });
});

router.post('/switch-org', requireAuth, (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const orgId = asString(req.body?.org_id);
    const org = get<any>('SELECT * FROM organizations WHERE id = ?', orgId);
    if (!org) throw new ApiError(404, 'Empresa não encontrada.');
    if (!auth.isPlatformAdmin) {
      const member = get<any>("SELECT id FROM organization_members WHERE org_id = ? AND user_id = ? AND status = 'active'", orgId, auth.user.id);
      if (!member || org.status !== 'active') throw new ApiError(403, 'Você não tem acesso a esta empresa.');
    }
    run('UPDATE sessions SET active_org_id = ? WHERE id = ?', orgId, auth.sessionId);
    audit({ orgId, userId: auth.user.id, ip: req.ip }, 'auth.switch_org', 'organization', orgId);
    res.json({ ok: true, org_id: orgId });
  } catch (e) { next(e); }
});

router.post('/change-password', requireAuth, (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.auth!;
    const current = asString(req.body?.current_password);
    const nextPassword = asString(req.body?.new_password);
    const user = get<any>('SELECT * FROM users WHERE id = ?', auth.user.id);
    if (!user || !bcrypt.compareSync(current, user.password_hash)) throw new ApiError(400, 'Senha atual incorreta.');
    const policy = checkPasswordPolicy(nextPassword);
    if (policy) throw new ApiError(400, policy);
    if (current === nextPassword) throw new ApiError(400, 'A nova senha deve ser diferente da atual.');
    run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', hashPassword(nextPassword), auth.user.id);
    run('DELETE FROM sessions WHERE user_id = ? AND id != ?', auth.user.id, auth.sessionId);
    audit({ orgId: auth.orgId, userId: auth.user.id, ip: req.ip }, 'auth.change_password', 'user', auth.user.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/forgot-password', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = asString(req.body?.email).trim().toLowerCase();
    if (!isEmail(email)) throw new ApiError(400, 'Informe um e-mail válido.');
    const user = get<any>('SELECT * FROM users WHERE email = ? COLLATE NOCASE', email);
    if (!user) { res.json({ ok: true, message: 'Se o e-mail estiver cadastrado, enviaremos as instruções de recuperação.' }); return; }
    if (!smtpConfigured() && process.env.NODE_ENV === 'production') {
      throw new ApiError(503, 'O serviço de e-mail ainda não está configurado nesta instalação. Peça ao administrador para redefinir sua senha em Operadores.');
    }
    const { raw, hash } = newResetToken();
    run('DELETE FROM password_resets WHERE user_id = ?', user.id);
    run('INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      uid(), user.id, hash, new Date(Date.now() + 60 * 60000).toISOString(), nowIso());
    const link = `${appUrl()}/reset-password?token=${encodeURIComponent(raw)}`;
    const mail = await sendMail(email, 'Redefinição de senha — Monches WhatsApp CRM',
      `<p>Olá, ${user.name}.</p><p>Recebemos um pedido para redefinir sua senha.</p><p><a href="${link}">Clique aqui para criar uma nova senha</a>. O link vale por 60 minutos.</p><p>Se você não fez este pedido, ignore este e-mail.</p>`,
      `Redefina sua senha em: ${link} (válido por 60 minutos).`);
    audit({ orgId: null, userId: user.id, ip: req.ip }, 'auth.forgot_password', 'user', user.id, { email_sent: mail.sent });
    const payload: any = { ok: true, message: 'Se o e-mail estiver cadastrado, enviaremos as instruções de recuperação.' };
    if (!smtpConfigured() && process.env.NODE_ENV !== 'production') payload.dev_reset_url = `/reset-password?token=${encodeURIComponent(raw)}`;
    res.json(payload);
  } catch (e) { next(e); }
});

router.post('/reset-password', (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = asString(req.body?.token);
    const password = asString(req.body?.password);
    const policy = checkPasswordPolicy(password);
    if (policy) throw new ApiError(400, policy);
    const row = get<any>('SELECT * FROM password_resets WHERE token_hash = ?', hashResetToken(token));
    if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) throw new ApiError(400, 'Link de recuperação inválido ou expirado. Solicite um novo.');
    tx(() => {
      run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', hashPassword(password), row.user_id);
      run('UPDATE password_resets SET used_at = ? WHERE id = ?', nowIso(), row.id);
      run('DELETE FROM sessions WHERE user_id = ?', row.user_id);
    });
    audit({ orgId: null, userId: row.user_id, ip: req.ip }, 'auth.reset_password', 'user', row.user_id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ------------------------------- Convites ------------------------------- */
function loadInvite(token: string) {
  const inv = get<any>(`SELECT i.*, o.name AS org_name, o.status AS org_status FROM invitations i JOIN organizations o ON o.id = i.org_id WHERE i.token_hash = ?`, hashInviteToken(token));
  if (!inv) throw new ApiError(404, 'Convite inválido.');
  if (inv.accepted_at) throw new ApiError(410, 'Este convite já foi utilizado.');
  if (new Date(inv.expires_at).getTime() < Date.now()) throw new ApiError(410, 'Este convite expirou. Peça um novo convite ao administrador.');
  if (inv.org_status !== 'active') throw new ApiError(403, 'A empresa deste convite está suspensa.');
  return inv;
}

router.get('/invites/:token', (req: Request, res: Response, next: NextFunction) => {
  try {
    const inv = loadInvite(req.params.token);
    res.json({
      org_name: inv.org_name, email: inv.email, name: inv.name || '', role: inv.role, role_label: ROLE_LABELS[inv.role] || inv.role,
      existing_user: Boolean(get('SELECT id FROM users WHERE email = ? COLLATE NOCASE', inv.email)),
    });
  } catch (e) { next(e); }
});

router.post('/invites/:token/accept', (req: Request, res: Response, next: NextFunction) => {
  try {
    const inv = loadInvite(req.params.token);
    let user = get<any>('SELECT * FROM users WHERE email = ? COLLATE NOCASE', inv.email);
    const password = asString(req.body?.password);
    const now = nowIso();
    if (user) {
      if (!bcrypt.compareSync(password, user.password_hash)) throw new ApiError(401, 'Senha incorreta para a conta existente.');
    } else {
      const name = asString(req.body?.name).trim() || inv.name || inv.email.split('@')[0];
      const policy = checkPasswordPolicy(password);
      if (policy) throw new ApiError(400, policy);
      const baseUsername = inv.email.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase() || 'user';
      let username = baseUsername; let i = 1;
      while (get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', username)) { i++; username = `${baseUsername}${i}`; }
      const id = uid();
      run('INSERT INTO users (id, name, username, email, password_hash, is_platform_admin, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?)',
        id, name, username, inv.email, hashPassword(password), now);
      user = get<any>('SELECT * FROM users WHERE id = ?', id);
    }
    const existing = get<any>('SELECT * FROM organization_members WHERE org_id = ? AND user_id = ?', inv.org_id, user.id);
    if (existing && existing.status === 'active') {
      run('UPDATE invitations SET accepted_at = ? WHERE id = ?', now, inv.id);
      throw new ApiError(409, 'Você já participa desta empresa. Faça login normalmente.');
    }
    if (existing) run("UPDATE organization_members SET role = ?, permissions = ?, status = 'active', updated_at = ? WHERE id = ?", inv.role, inv.permissions || '{}', now, existing.id);
    else run('INSERT INTO organization_members (id, org_id, user_id, role, permissions, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      uid(), inv.org_id, user.id, inv.role, inv.permissions || '{}', 'active', now, now);
    run('UPDATE invitations SET accepted_at = ? WHERE id = ?', now, inv.id);
    const session = createSession(user.id, inv.org_id, req);
    setSessionCookie(res, session.token);
    audit({ orgId: inv.org_id, userId: user.id, ip: req.ip }, 'invite.accept', 'invitation', inv.id, { role: inv.role });
    const orgs = organizationsFor(user);
    res.json({ user: publicUser(user, orgs), active_org: orgs.find((o) => o.id === inv.org_id), role: inv.role });
  } catch (e) { next(e); }
});

export default router;
