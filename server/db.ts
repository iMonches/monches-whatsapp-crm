import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { markDirty, restoreBaileysIfMissing, restoreDbIfMissing } from './backup.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const AUTH_DIR = path.join(DATA_DIR, 'baileys');
const DB_PATH = path.join(DATA_DIR, 'monches.db');
fs.mkdirSync(DATA_DIR, { recursive: true });

/* Com o backup no Supabase Storage ativo, restaura o banco e as sessões do WhatsApp
   quando o disco local está vazio (deploy/reinício em hospedagem sem disco fixo). */
await restoreDbIfMissing(DB_PATH);
await restoreBaileysIfMissing(AUTH_DIR);
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

/** Gera uma cópia consistente do banco (segura mesmo com o banco em uso) para enviar à nuvem. */
export function snapshotDatabase(): Buffer {
  const tmp = path.join(os.tmpdir(), `monches-snapshot-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    return fs.readFileSync(tmp);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
  }
}

export function all<T = any>(sql: string, ...params: any[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function get<T = any>(sql: string, ...params: any[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function run(sql: string, ...params: any[]): { changes: number; lastInsertRowid: number } {
  const r = db.prepare(sql).run(...params);
  if (Number(r.changes) > 0) markDirty();
  return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
}
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function initSchema() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'active',
    plan TEXT NOT NULL DEFAULT 'pro', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT UNIQUE COLLATE NOCASE, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, is_platform_admin INTEGER NOT NULL DEFAULT 0, must_change_password INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, last_login_at TEXT
  );
  CREATE TABLE IF NOT EXISTS organization_members (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL DEFAULT 'operator',
    permissions TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(org_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS roles (
    key TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, permissions TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS permissions (
    key TEXT PRIMARY KEY, label TEXT NOT NULL, group_name TEXT NOT NULL, description TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
    active_org_id TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, ip TEXT, user_agent TEXT
  );
  CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invitations (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, email TEXT NOT NULL COLLATE NOCASE,
    name TEXT, role TEXT NOT NULL DEFAULT 'operator', permissions TEXT NOT NULL DEFAULT '{}', token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL, accepted_at TEXT, created_by TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS whatsapp_instances (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'baileys', status TEXT NOT NULL DEFAULT 'disconnected', phone_number TEXT,
    display_name TEXT, external_id TEXT, config TEXT NOT NULL DEFAULT '{}', ai_enabled INTEGER NOT NULL DEFAULT 1,
    last_error TEXT, connected_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS whatsapp_sessions (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    instance_id TEXT NOT NULL UNIQUE REFERENCES whatsapp_instances(id) ON DELETE CASCADE,
    status TEXT NOT NULL, auth_state_path TEXT, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, wa_instance_id TEXT,
    phone TEXT NOT NULL, name TEXT, push_name TEXT, avatar_url TEXT, email TEXT, company TEXT,
    tags TEXT NOT NULL DEFAULT '[]', notes TEXT, assigned_to TEXT, source TEXT NOT NULL DEFAULT 'whatsapp',
    first_contact_at TEXT, last_contact_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(org_id, phone)
  );
  CREATE TABLE IF NOT EXISTS conversation_categories (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#34d380', position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(org_id, name)
  );
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, wa_instance_id TEXT,
    status TEXT NOT NULL DEFAULT 'open', mode TEXT NOT NULL DEFAULT 'ai', category_id TEXT, assigned_to TEXT,
    is_important INTEGER NOT NULL DEFAULT 0, unread_count INTEGER NOT NULL DEFAULT 0,
    last_message_at TEXT, last_message_preview TEXT, last_message_from TEXT, ai_summary TEXT,
    first_response_seconds INTEGER, resolved_by_ai INTEGER NOT NULL DEFAULT 0, closed_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conversation_labels (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, label TEXT NOT NULL,
    created_at TEXT NOT NULL, UNIQUE(conversation_id, label)
  );
  CREATE TABLE IF NOT EXISTS conversation_assignments (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, assigned_to TEXT, assigned_by TEXT,
    reason TEXT, created_at TEXT NOT NULL, ended_at TEXT
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, wa_instance_id TEXT,
    direction TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'text', content TEXT, media_url TEXT, media_mime TEXT,
    media_name TEXT, media_size INTEGER, caption TEXT, reply_to_id TEXT, wa_message_id TEXT, status TEXT NOT NULL DEFAULT 'sent',
    error TEXT, sent_by_user TEXT, sent_by_ai INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_dedupe ON messages(wa_instance_id, wa_message_id) WHERE wa_message_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS message_attachments (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, url TEXT NOT NULL, mime TEXT, name TEXT,
    size INTEGER, kind TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_agents (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'Assistente Monches', provider TEXT NOT NULL DEFAULT 'nvidia',
    base_url TEXT NOT NULL DEFAULT 'https://integrate.api.nvidia.com/v1', model TEXT NOT NULL DEFAULT 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    api_key_enc TEXT, temperature REAL NOT NULL DEFAULT 0.3, max_tokens INTEGER NOT NULL DEFAULT 700,
    system_prompt TEXT NOT NULL DEFAULT '', is_active INTEGER NOT NULL DEFAULT 1, auto_reply_enabled INTEGER NOT NULL DEFAULT 1,
    handoff_keywords TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_instructions (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, title TEXT NOT NULL,
    content TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_knowledge (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, title TEXT NOT NULL,
    category TEXT, content TEXT NOT NULL, source TEXT, tags TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'pending',
    created_by TEXT, approved_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_training_sessions (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, user_id TEXT,
    title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_training_examples (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES ai_training_sessions(id) ON DELETE CASCADE, role TEXT NOT NULL,
    content TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_approvals (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    knowledge_id TEXT NOT NULL REFERENCES ai_knowledge(id) ON DELETE CASCADE, requested_by TEXT, reviewed_by TEXT,
    status TEXT NOT NULL DEFAULT 'pending', review_note TEXT, created_at TEXT NOT NULL, reviewed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS automations (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name TEXT NOT NULL,
    description TEXT, trigger_type TEXT NOT NULL, conditions TEXT NOT NULL DEFAULT '{}', actions TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS automation_executions (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    automation_id TEXT REFERENCES automations(id) ON DELETE SET NULL, conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', due_at TEXT, created_at TEXT NOT NULL, executed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS business_hours (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, day_of_week INTEGER NOT NULL,
    is_open INTEGER NOT NULL DEFAULT 1, open_time TEXT NOT NULL DEFAULT '08:00', close_time TEXT NOT NULL DEFAULT '18:00',
    break_start TEXT, break_end TEXT, UNIQUE(org_id, day_of_week)
  );
  CREATE TABLE IF NOT EXISTS holidays (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, date TEXT NOT NULL,
    name TEXT NOT NULL, UNIQUE(org_id, date)
  );
  CREATE TABLE IF NOT EXISTS pipelines (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pipeline_stages (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    pipeline_id TEXT NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#34d380',
    position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS opportunities (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, conversation_id TEXT,
    pipeline_id TEXT NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE, stage_id TEXT NOT NULL REFERENCES pipeline_stages(id) ON DELETE CASCADE,
    title TEXT NOT NULL, value REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', owner_id TEXT, notes TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS internal_notes (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE, contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
    author_id TEXT, content TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, user_id TEXT,
    type TEXT NOT NULL, title TEXT NOT NULL, body TEXT, link TEXT, read_at TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY, org_id TEXT, user_id TEXT, action TEXT NOT NULL, entity TEXT, entity_id TEXT, detail TEXT,
    ip TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, key TEXT NOT NULL, value TEXT NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY(org_id, key)
  );
  CREATE TABLE IF NOT EXISTS quick_replies (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, shortcut TEXT NOT NULL,
    content TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL, UNIQUE(org_id, shortcut)
  );

  CREATE INDEX IF NOT EXISTS idx_conversations_org ON conversations(org_id, last_message_at DESC);
  CREATE INDEX IF NOT EXISTS idx_conversations_contact ON conversations(contact_id);
  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_org ON messages(org_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_contacts_org ON contacts(org_id, phone);
  CREATE INDEX IF NOT EXISTS idx_contacts_name ON contacts(org_id, name);
  CREATE INDEX IF NOT EXISTS idx_notifications_org ON notifications(org_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_logs(org_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_exec_due ON automation_executions(status, due_at);
  CREATE INDEX IF NOT EXISTS idx_knowledge_org ON ai_knowledge(org_id, status);
  CREATE INDEX IF NOT EXISTS idx_assignments_conv ON conversation_assignments(conversation_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_members_user ON organization_members(user_id);
  `);
  /* Migrações incrementais em bancos já existentes */
  try { db.exec('ALTER TABLE messages ADD COLUMN transcript TEXT'); } catch { /* coluna já existe */ }
  try { db.exec('ALTER TABLE contacts ADD COLUMN cpf TEXT'); } catch { /* coluna já existe */ }
  try { db.exec('ALTER TABLE contacts ADD COLUMN process_number TEXT'); } catch { /* coluna já existe */ }
  db.exec(`
  CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name TEXT NOT NULL,
    instance_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', message_mode TEXT NOT NULL DEFAULT 'ai',
    template TEXT, instructions TEXT, fallback_template TEXT, attachments TEXT NOT NULL DEFAULT '[]', link_text TEXT,
    delay_min INTEGER NOT NULL DEFAULT 10, delay_max INTEGER NOT NULL DEFAULT 25,
    total INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
    created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT
  );
  CREATE TABLE IF NOT EXISTS campaign_targets (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, phone TEXT NOT NULL, name TEXT,
    status TEXT NOT NULL DEFAULT 'pending', message TEXT, error TEXT, conversation_id TEXT, sent_at TEXT,
    created_at TEXT NOT NULL, UNIQUE(campaign_id, phone)
  );
  CREATE INDEX IF NOT EXISTS idx_campaign_targets ON campaign_targets(campaign_id, status);
  `);
}
