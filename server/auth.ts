import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { all, get, run, tx } from './db.js';
import { ApiError, appSecret, emitOrg, emitToUser, encryptSecret, hmac, jsonParse, nowIso, randomToken, sha256, slugify, uid } from './lib.js';
import { getSetting } from './hours.js';

export const SESSION_COOKIE = 'monches_session';
export const SESSION_DAYS = 7;

export const PERMISSIONS: { key: string; label: string; group: string }[] = [
  { key: 'conversations.view', label: 'Visualizar conversas', group: 'Conversas' },
  { key: 'conversations.reply', label: 'Responder mensagens', group: 'Conversas' },
  { key: 'conversations.assign', label: 'Assumir e transferir atendimentos', group: 'Conversas' },
  { key: 'contacts.view', label: 'Visualizar contatos', group: 'CRM' },
  { key: 'contacts.manage', label: 'Editar contatos e oportunidades', group: 'CRM' },
  { key: 'categories.manage', label: 'Gerenciar categorias', group: 'CRM' },
  { key: 'crm.manage', label: 'Gerenciar Kanban e etapas', group: 'CRM' },
  { key: 'reports.view', label: 'Consultar relatórios', group: 'Gestão' },
  { key: 'ai.manage', label: 'Gerenciar e configurar IA', group: 'Inteligência artificial' },
  { key: 'ai.train', label: 'Treinar IA e aprovar conhecimento', group: 'Inteligência artificial' },
  { key: 'whatsapp.manage', label: 'Conectar e gerenciar WhatsApp', group: 'Canais' },
  { key: 'automations.manage', label: 'Gerenciar automações', group: 'Automação' },
  { key: 'operators.manage', label: 'Gerenciar operadores e convites', group: 'Administração' },
  { key: 'settings.manage', label: 'Alterar configurações da empresa', group: 'Administração' },
];
export const ALL_PERMISSIONS = PERMISSIONS.map((p) => p.key);

export const ROLE_LABELS: Record<string, string> = {
  owner: 'Administrador principal', admin: 'Administrador', supervisor: 'Supervisor', operator: 'Operador',
};
export const ROLE_PERMISSIONS: Record<string, string[]> = {
  owner: [...ALL_PERMISSIONS],
  admin: [...ALL_PERMISSIONS],
  supervisor: [
    'conversations.view', 'conversations.reply', 'conversations.assign', 'contacts.view', 'contacts.manage',
    'categories.manage', 'crm.manage', 'reports.view', 'ai.train', 'automations.manage',
  ],
  operator: ['conversations.view', 'conversations.reply', 'conversations.assign', 'contacts.view', 'crm.manage'],
};

export interface AuthContext {
  user: { id: string; name: string; username: string | null; email: string; is_platform_admin: number; must_change_password: number };
  org: { id: string; name: string; slug: string; status: string; plan: string };
  orgId: string;
  role: string;
  isPlatformAdmin: boolean;
  permissions: string[];
  sessionId: string;
  ip: string;
}

export function effectivePermissions(role: string, overrides: any): string[] {
  const set = new Set<string>(ROLE_PERMISSIONS[role] ?? ROLE_PERMISSIONS.operator);
  if (overrides && typeof overrides === 'object') {
    for (const [k, v] of Object.entries(overrides)) {
      if (v === true) set.add(k);
      if (v === false) set.delete(k);
    }
  }
  return [...set].filter((p) => ALL_PERMISSIONS.includes(p));
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 12);
}

export function seedReferenceData() {
  for (const p of PERMISSIONS) {
    run(`INSERT INTO permissions (key, label, group_name, description) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET label = excluded.label, group_name = excluded.group_name`,
    p.key, p.label, p.group, null);
  }
  for (const [key, name] of Object.entries(ROLE_LABELS)) {
    const perms = key === 'owner' || key === 'admin' ? ALL_PERMISSIONS : ROLE_PERMISSIONS[key];
    run(`INSERT INTO roles (key, name, description, permissions) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET name = excluded.name, permissions = excluded.permissions`,
    key, name, key === 'owner' ? 'Controle total do ambiente' : null, JSON.stringify(perms));
  }
}

const DEFAULT_SYSTEM_PROMPT =
  'Você conversa como uma pessoa real do escritório, em primeira pessoa, com naturalidade, empatia e objetividade. ' +
  'Fale em nome do seu nome de atendimento e da empresa, como se fosse uma pessoa do time. ' +
  'Ajude o cliente, entenda o que ele precisa e conduza a conversa até o próximo passo. ' +
  'Nunca diga nem insinue que é uma inteligência artificial, robô, assistente virtual, chatbot ou automação. ' +
  'Nunca invente preços, prazos ou dados do caso concreto; quando não souber, diga com naturalidade que vai confirmar e retorne.';
const DEFAULT_HANDOFF_KEYWORDS = ['falar com uma pessoa', 'falar com alguém', 'falar com atendente', 'falar com humano', 'falar com a doutora', 'falar com o advogado', 'falar com o yamonchi'];

export function seedOrgDefaults(orgId: string) {
  const now = nowIso();
  const hasCats = get('SELECT id FROM conversation_categories WHERE org_id = ? LIMIT 1', orgId);
  if (!hasCats) {
    const cats = [
      ['Novos clientes', '#38bdf8'], ['Interessados', '#34d380'], ['Orçamentos', '#f59e0b'],
      ['Negociação', '#a78bfa'], ['Fechamento', '#22c55e'], ['Pós-venda', '#60a5fa'],
    ];
    cats.forEach(([name, color], i) => run('INSERT INTO conversation_categories (id, org_id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?, ?)', uid(), orgId, name, color, i, now));
  }
  const hasPipe = get('SELECT id FROM pipelines WHERE org_id = ? LIMIT 1', orgId);
  if (!hasPipe) {
    const pipelineId = uid();
    run('INSERT INTO pipelines (id, org_id, name, is_default, created_at) VALUES (?, ?, ?, 1, ?)', pipelineId, orgId, 'Comercial', now);
    const stages = [
      ['Novo contato', '#64748b'], ['Primeiro atendimento', '#38bdf8'], ['Interessado', '#34d380'],
      ['Orçamento enviado', '#f59e0b'], ['Em negociação', '#a78bfa'], ['Fechado', '#22c55e'], ['Perdido', '#ef4444'],
    ];
    stages.forEach(([name, color], i) => run('INSERT INTO pipeline_stages (id, org_id, pipeline_id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', uid(), orgId, pipelineId, name, color, i, now));
  }
  const hasAgent = get('SELECT id FROM ai_agents WHERE org_id = ?', orgId);
  if (!hasAgent) {
    const envKey = process.env.NVIDIA_API_KEY || '';
    run(`INSERT INTO ai_agents (id, org_id, name, provider, base_url, model, api_key_enc, temperature, max_tokens, system_prompt, is_active, auto_reply_enabled, handoff_keywords, created_at, updated_at)
         VALUES (?, ?, ?, 'nvidia', ?, ?, ?, 0.5, 1200, ?, 1, 1, ?, ?, ?)`,
    uid(), orgId, 'Atendente', process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1',
    process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b', envKey ? encryptSecret(envKey) : null,
    DEFAULT_SYSTEM_PROMPT, JSON.stringify(DEFAULT_HANDOFF_KEYWORDS), now, now);
  }
  const hasHours = get('SELECT id FROM business_hours WHERE org_id = ? LIMIT 1', orgId);
  if (!hasHours) {
    for (let d = 0; d < 7; d++) {
      const open = d >= 1 && d <= 5 ? 1 : 0;
      run('INSERT INTO business_hours (id, org_id, day_of_week, is_open, open_time, close_time, break_start, break_end) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        uid(), orgId, d, open, '08:00', '18:00', open ? '12:00' : null, open ? '13:00' : null);
    }
  }
  if (getSetting(orgId, 'timezone', null) === null) {
    run('INSERT OR IGNORE INTO settings (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)', orgId, 'timezone', JSON.stringify('America/Sao_Paulo'), now);
  }
  if (getSetting(orgId, 'out_of_hours_message', null) === null) {
    const msg = 'Oi! Agora o escritório está fechado, mas pode deixar sua mensagem por aqui que assim que abrir eu te respondo. Atendemos de segunda a sexta, das 7h às 18h.';
    run('INSERT OR IGNORE INTO settings (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)', orgId, 'out_of_hours_message', JSON.stringify(msg), now);
  }
}

export function uniqueSlug(base: string): string {
  const root = slugify(base).slice(0, 40) || 'empresa';
  let slug = root;
  let i = 1;
  while (get('SELECT id FROM organizations WHERE slug = ?', slug)) { i++; slug = `${root}-${i}`; }
  return slug;
}

export function createOrganization(name: string, ownerUserId?: string): string {
  const id = uid();
  const now = nowIso();
  tx(() => {
    run('INSERT INTO organizations (id, name, slug, status, plan, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, name.trim(), uniqueSlug(name), 'active', 'pro', now, now);
    seedOrgDefaults(id);
    if (ownerUserId) {
      run('INSERT INTO organization_members (id, org_id, user_id, role, permissions, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        uid(), id, ownerUserId, 'owner', '{}', 'active', now, now);
    }
  });
  return id;
}

export function seedPlatformAdmin() {
  seedReferenceData();
  let admin = get<any>("SELECT * FROM users WHERE username = 'monches'");
  if (!admin) {
    const id = uid();
    const now = nowIso();
    run('INSERT INTO users (id, name, username, email, password_hash, is_platform_admin, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
      id, 'Administrador Monches', 'monches', 'admin@monches.local', hashPassword('7102'), now);
    admin = get<any>('SELECT * FROM users WHERE id = ?', id);
    createOrganization('Monches', id);
  }
  const orgCount = get<any>('SELECT COUNT(*) AS n FROM organizations');
  if (!orgCount || orgCount.n === 0) createOrganization('Monches', admin.id);
  return admin;
}

export function createSession(userId: string, orgId: string | null, req: Request): { token: string; sessionId: string; expiresAt: string } {
  const token = randomToken(32);
  const id = uid();
  const now = nowIso();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  run('INSERT INTO sessions (id, user_id, token_hash, active_org_id, expires_at, created_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, userId, hmac(token), orgId, expires, now, now, req.ip || null, (req.headers['user-agent'] || '').slice(0, 300));
  return { token, sessionId: id, expiresAt: expires };
}

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_DAYS * 86400000, path: '/',
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

export function loadAuth(req: Request): AuthContext | null {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = hmac(token);
  const session = get<any>('SELECT * FROM sessions WHERE token_hash = ?', tokenHash);
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) {
    run('DELETE FROM sessions WHERE id = ?', session.id);
    return null;
  }
  const user = get<any>('SELECT id, name, username, email, is_platform_admin, must_change_password FROM users WHERE id = ?', session.user_id);
  if (!user) return null;

  let orgId: string | null = session.active_org_id;
  let membership: any = orgId ? get<any>('SELECT * FROM organization_members WHERE org_id = ? AND user_id = ?', orgId, user.id) : null;
  const isPlatform = Boolean(user.is_platform_admin);

  if (!orgId || (!membership && !isPlatform)) {
    const first = get<any>(
      `SELECT om.* FROM organization_members om JOIN organizations o ON o.id = om.org_id
       WHERE om.user_id = ? AND om.status = 'active' ORDER BY om.created_at LIMIT 1`, user.id);
    if (first) { orgId = first.org_id; membership = first; }
    else if (isPlatform) { const o = get<any>('SELECT id FROM organizations ORDER BY created_at LIMIT 1'); orgId = o?.id ?? null; membership = null; }
    else return null;
  }
  if (!orgId) return null;
  const org = get<any>('SELECT id, name, slug, status, plan FROM organizations WHERE id = ?', orgId);
  if (!org) return null;
  if (!isPlatform) {
    if (!membership || membership.status !== 'active') return null;
    if (org.status !== 'active') return null;
  }
  if (session.active_org_id !== orgId) run('UPDATE sessions SET active_org_id = ? WHERE id = ?', orgId, session.id);
  if (Date.now() - new Date(session.last_seen_at).getTime() > 60000) run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', nowIso(), session.id);

  let permissions: string[];
  let role: string;
  if (isPlatform) { permissions = ALL_PERMISSIONS; role = membership?.role ?? 'owner'; }
  else { role = membership.role; permissions = effectivePermissions(role, jsonParse(membership.permissions, {})); }

  return {
    user: { id: user.id, name: user.name, username: user.username, email: user.email, is_platform_admin: user.is_platform_admin, must_change_password: user.must_change_password },
    org: { id: org.id, name: org.name, slug: org.slug, status: org.status, plan: org.plan },
    orgId, role, isPlatformAdmin: isPlatform, permissions, sessionId: session.id, ip: req.ip || '',
  };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const auth = loadAuth(req);
  if (!auth) return next(new ApiError(401, 'Sessão inválida ou expirada. Entre novamente.'));
  req.auth = auth;
  next();
}

export function requirePerm(permission: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const auth = req.auth;
    if (!auth) return next(new ApiError(401, 'Não autenticado.'));
    if (!auth.isPlatformAdmin && !auth.permissions.includes(permission)) {
      return next(new ApiError(403, 'Você não tem permissão para realizar esta ação.'));
    }
    next();
  };
}

export function requireAnyPerm(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const auth = req.auth;
    if (!auth) return next(new ApiError(401, 'Não autenticado.'));
    if (!auth.isPlatformAdmin && !permissions.some((p) => auth.permissions.includes(p))) {
      return next(new ApiError(403, 'Você não tem permissão para acessar este recurso.'));
    }
    next();
  };
}

export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth?.isPlatformAdmin) return next(new ApiError(403, 'Ação exclusiva do administrador principal.'));
  next();
}

export function newInviteToken(): { raw: string; hash: string } {
  const raw = randomToken(24);
  return { raw, hash: sha256(`${raw}.${appSecret()}`) };
}
export function hashInviteToken(raw: string): string { return sha256(`${raw}.${appSecret()}`); }
export function newResetToken(): { raw: string; hash: string } {
  const raw = randomToken(32);
  return { raw, hash: hmac(`reset:${raw}`) };
}
export function hashResetToken(raw: string): string { return hmac(`reset:${raw}`); }

export function audit(auth: { orgId?: string | null; userId?: string | null; ip?: string }, action: string, entity?: string, entityId?: string, detail?: any) {
  try {
    run('INSERT INTO audit_logs (id, org_id, user_id, action, entity, entity_id, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      uid(), auth.orgId ?? null, auth.userId ?? null, action, entity ?? null, entityId ?? null, detail ? JSON.stringify(detail).slice(0, 4000) : null, auth.ip ?? null, nowIso());
  } catch (e) { console.error('[audit]', e); }
}

export function notify(orgId: string, type: string, title: string, body?: string, link?: string, userId?: string | null) {
  const id = uid();
  const row = { id, org_id: orgId, user_id: userId ?? null, type, title, body: body ?? null, link: link ?? null, read_at: null, created_at: nowIso() };
  run('INSERT INTO notifications (id, org_id, user_id, type, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, orgId, row.user_id, type, title, row.body, row.link, row.created_at);
  if (row.user_id) emitToUser(orgId, row.user_id, 'notification', row);
  else emitOrg(orgId, 'notification', row);
  return row;
}

export function checkPasswordPolicy(password: string): string | null {
  if (typeof password !== 'string' || password.length < 4) return 'A senha deve ter pelo menos 4 caracteres.';
  if (password.length > 128) return 'A senha é muito longa.';
  return null;
}

export function randomPassword(): string {
  return crypto.randomBytes(18).toString('base64url');
}
