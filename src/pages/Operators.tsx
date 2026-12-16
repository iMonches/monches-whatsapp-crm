import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, CheckCircle2, Clock, History, KeyRound, Mail, Pencil, Plus, RefreshCw, Send, ShieldCheck, Trash2, UserCog, UserPlus, XCircle,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/toast';
import { Avatar, Badge, Button, CopyField, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader, Select, Tabs, Textarea } from '../components/ui';
import { cn, formatDateTime, relativeTime, ROLE_LABELS } from '../lib/format';

function PermissionPicker({ permissions, value, onChange, disabled }: { permissions: any[]; value: Record<string, boolean>; onChange: (v: Record<string, boolean>) => void; disabled?: boolean }) {
  const groups = useMemo(() => { const map: Record<string, any[]> = {}; for (const p of permissions) { (map[p.group] ||= []).push(p); } return Object.entries(map); }, [permissions]);
  return (
    <div className="space-y-4">
      {groups.map(([group, perms]) => (
        <div key={group}>
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink-500">{group}</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {perms.map((p) => (
              <label key={p.key} className={cn('flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition', value[p.key] ? 'border-brand-500/30 bg-brand-500/[.06] text-ink-100' : 'border-ink-700/60 bg-ink-900/40 text-ink-400', disabled && 'cursor-not-allowed opacity-60')}>
                <input type="checkbox" checked={Boolean(value[p.key])} disabled={disabled} onChange={(e) => onChange({ ...value, [p.key]: e.target.checked })} className="mt-0.5 h-4 w-4 shrink-0 accent-brand-500" /><span className="leading-snug">{p.label}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function OperatorsPage() {
  const { me, can, refresh } = useAuth(); const toast = useToast();
  const [tab, setTab] = useState('operators');
  const [data, setData] = useState<any>({ items: [], invitations: [], can_manage_owners: false, smtp_configured: false });
  const [permissions, setPermissions] = useState<any[]>([]); const [roles, setRoles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [audit, setAudit] = useState<any[]>([]); const [auditLoading, setAuditLoading] = useState(false); const [auditError, setAuditError] = useState('');
  const [busy, setBusy] = useState('');
  const [creds, setCreds] = useState<{ title: string; name: string; username: string; password: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false); const [createForm, setCreateForm] = useState({ name: '', email: '', username: '', role: 'operator', password: '', permissions: {} as Record<string, boolean> }); const [createError, setCreateError] = useState(''); const [creating, setCreating] = useState(false);
  const [editTarget, setEditTarget] = useState<any | null>(null); const [editForm, setEditForm] = useState({ role: 'operator', status: 'active', permissions: {} as Record<string, boolean> }); const [editError, setEditError] = useState(''); const [editSaving, setEditSaving] = useState(false);
  const [invForm, setInvForm] = useState({ email: '', name: '', role: 'operator', permissions: {} as Record<string, boolean> }); const [invSending, setInvSending] = useState(false); const [invError, setInvError] = useState(''); const [invResult, setInvResult] = useState<{ invite_url: string; email_sent: boolean; email: string } | null>(null);

  const defaultsFor = useCallback((role: string) => { const r = roles.find((x) => x.key === role); const out: Record<string, boolean> = {}; for (const p of permissions) out[p.key] = Boolean(r?.permissions?.includes(p.key)); return out; }, [roles, permissions]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [ops, perms] = await Promise.all([api<any>('/api/operators'), api<{ permissions: any[]; roles: any[] }>('/api/permissions')]);
      setData(ops); setPermissions(perms.permissions); setRoles(perms.roles); setError('');
    } catch (e) { if (!silent) setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, []);
  const loadAudit = useCallback(async () => {
    setAuditLoading(true); setAuditError('');
    try { const d = await api<{ items: any[] }>('/api/audit-logs?limit=150'); setAudit(d.items); }
    catch (e) { setAuditError(errorMessage(e)); } finally { setAuditLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (tab === 'audit') void loadAudit(); }, [tab, loadAudit]);

  const roleOptions = (includeOwner: boolean) => ['operator', 'supervisor', 'admin', ...(includeOwner ? ['owner'] : [])];
  const openCreate = () => { setCreateForm({ name: '', email: '', username: '', role: 'operator', password: '', permissions: defaultsFor('operator') }); setCreateError(''); setCreateOpen(true); };
  const create = async () => {
    setCreateError('');
    if (createForm.name.trim().length < 2) { setCreateError('Informe o nome do operador.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(createForm.email)) { setCreateError('Informe um e-mail válido.'); return; }
    setCreating(true);
    try {
      const d = await api<any>('/api/operators', { method: 'POST', json: { name: createForm.name.trim(), email: createForm.email.trim(), username: createForm.username.trim() || undefined, role: createForm.role, password: createForm.password || undefined, permissions: createForm.permissions } });
      setCreateOpen(false); await load(true);
      if (d.temporary_password) setCreds({ title: 'Acesso criado', name: d.operator.name, username: d.operator.username, password: d.temporary_password });
      else toast.success('Operador criado com a senha informada.');
    } catch (e) { setCreateError(errorMessage(e)); } finally { setCreating(false); }
  };
  const openEdit = (op: any) => {
    const effective: Record<string, boolean> = {}; for (const p of permissions) effective[p.key] = op.permissions.includes(p.key);
    setEditTarget(op); setEditForm({ role: op.role, status: op.status, permissions: effective }); setEditError('');
  };
  const saveEdit = async () => {
    if (!editTarget) return; setEditError(''); setEditSaving(true);
    try {
      await api(`/api/operators/${editTarget.id}`, { method: 'PATCH', json: { role: editForm.role, status: editForm.status, permissions: editForm.permissions } });
      toast.success('Operador atualizado.'); setEditTarget(null); await load(true); await refresh();
    } catch (e) { setEditError(errorMessage(e)); } finally { setEditSaving(false); }
  };
  const resetPassword = async (op: any) => {
    if (!window.confirm(`Redefinir a senha de ${op.name}? As sessões abertas serão encerradas e uma senha temporária será gerada.`)) return;
    setBusy(op.id);
    try { const d = await api<{ temporary_password: string }>(`/api/operators/${op.id}/reset-password`, { method: 'POST', json: {} }); setCreds({ title: 'Senha redefinida', name: op.name, username: op.username, password: d.temporary_password }); await load(true); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };
  const remove = async (op: any) => {
    if (!window.confirm(`Remover ${op.name} desta empresa? Se a conta não participar de outra empresa, ela também será excluída. O histórico de conversas é preservado.`)) return;
    setBusy(op.id);
    try { const d = await api<{ removed_account: boolean }>(`/api/operators/${op.id}`, { method: 'DELETE' }); toast.success(d.removed_account ? 'Operador removido e conta excluída.' : 'Operador removido desta empresa.'); await load(true); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };
  const sendInvite = async () => {
    setInvError(''); setInvResult(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invForm.email)) { setInvError('Informe um e-mail válido.'); return; }
    setInvSending(true);
    try {
      const d = await api<any>('/api/invitations', { method: 'POST', json: { email: invForm.email.trim(), name: invForm.name.trim(), role: invForm.role, permissions: invForm.permissions } });
      setInvResult({ invite_url: d.invite_url, email_sent: d.email_sent, email: invForm.email.trim() }); setInvForm({ email: '', name: '', role: 'operator', permissions: defaultsFor('operator') }); await load(true);
    } catch (e) { setInvError(errorMessage(e)); } finally { setInvSending(false); }
  };
  const cancelInvite = async (inv: any) => {
    if (!window.confirm(`Cancelar o convite de ${inv.email}?`)) return;
    setBusy(inv.id);
    try { await api(`/api/invitations/${inv.id}`, { method: 'DELETE' }); toast.success('Convite cancelado.'); await load(true); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };

  const tabs = useMemo(() => [{ key: 'operators', label: 'Operadores', icon: UserCog, count: data.items.length }, { key: 'invitations', label: 'Convites', icon: Mail, count: data.invitations.length }, { key: 'audit', label: 'Atividades', icon: History }], [data]);

  if (loading) return <LoadingState label="Carregando operadores..." />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;

  return (
    <div className="animate-fade-up">
      <PageHeader icon={UserCog} title="Operadores e permissões" subtitle="Crie acessos, defina perfis e controle exatamente o que cada pessoa pode fazer. Permissões são validadas no servidor em cada requisição." actions={<><Button variant="secondary" size="sm" onClick={() => void load(true)}><RefreshCw size={14} /> Atualizar</Button><Button size="sm" onClick={openCreate}><UserPlus size={15} /> Novo operador</Button></>} />
      <Tabs items={tabs} value={tab} onChange={setTab} className="mb-5 w-fit max-w-full" />

      {tab === 'operators' && (
        <div className="surface overflow-hidden">
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-ink-800 bg-ink-900/50 text-[10px] uppercase tracking-wider text-ink-500"><tr><th className="px-4 py-3 font-semibold">Operador</th><th className="px-4 py-3 font-semibold">Perfil</th><th className="px-4 py-3 font-semibold">Status</th><th className="px-4 py-3 font-semibold">Último acesso</th><th className="px-4 py-3 font-semibold">Criado em</th><th className="px-2 py-3 text-right font-semibold">Ações</th></tr></thead>
              <tbody className="divide-y divide-ink-800/70">
                {data.items.map((op: any) => {
                  const self = op.user_id === me?.user.id; const locked = op.role === 'owner' && !data.can_manage_owners;
                  return (
                    <tr key={op.id} className="table-row-hover">
                      <td className="px-4 py-3"><div className="flex items-center gap-3"><div className="relative"><Avatar name={op.name} size="sm" />{op.online && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-ink-850 bg-brand-400" title="Online agora" />}</div><div className="min-w-0"><div className="flex items-center gap-1.5 font-semibold text-ink-100">{op.name}{self && <Badge className="bg-ink-700/70 px-1.5 py-0 text-[10px] text-ink-300">Você</Badge>}{op.is_platform_admin && <Badge className="border border-amber-500/20 bg-amber-500/10 px-1.5 py-0 text-[10px] text-amber-300">Principal</Badge>}</div><div className="mt-0.5 truncate text-[11px] text-ink-500">{op.email}{op.username ? ` · @${op.username}` : ''}</div></div></div></td>
                      <td className="px-4 py-3"><Badge className={op.role === 'owner' || op.role === 'admin' ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : op.role === 'supervisor' ? 'border border-sky-500/20 bg-sky-500/10 text-sky-300' : ''}>{ROLE_LABELS[op.role] || op.role}</Badge></td>
                      <td className="px-4 py-3"><Badge className={op.status === 'active' ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-red-500/20 bg-red-500/10 text-red-300'}>{op.status === 'active' ? 'Ativo' : 'Inativo'}</Badge></td>
                      <td className="px-4 py-3 text-ink-400">{op.online ? <span className="text-brand-300">Online agora</span> : op.last_login_at ? relativeTime(op.last_login_at) : 'Nunca acessou'}</td>
                      <td className="px-4 py-3 text-ink-400">{formatDateTime(op.created_at)}</td>
                      <td className="px-2 py-3"><div className="flex justify-end gap-1"><Button size="icon" variant="ghost" title={locked ? 'Somente o administrador principal pode alterar' : 'Editar perfil e permissões'} aria-label="Editar operador" disabled={locked} onClick={() => openEdit(op)}><Pencil size={15} /></Button><Button size="icon" variant="ghost" title="Redefinir senha" aria-label="Redefinir senha" loading={busy === op.id} disabled={locked || (op.is_platform_admin && !self)} onClick={() => void resetPassword(op)}><KeyRound size={15} /></Button>{!self && <Button size="icon" variant="ghost" title="Remover da empresa" aria-label="Remover operador" className="text-red-300 hover:bg-red-500/10" disabled={locked} onClick={() => void remove(op)}><Trash2 size={15} /></Button>}</div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="divide-y divide-ink-800/70 md:hidden">
            {data.items.map((op: any) => {
              const self = op.user_id === me?.user.id; const locked = op.role === 'owner' && !data.can_manage_owners;
              return (
                <div key={op.id} className="p-4">
                  <div className="flex items-start gap-3"><div className="relative"><Avatar name={op.name} size="sm" />{op.online && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-ink-850 bg-brand-400" />}</div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink-100">{op.name}{self && <Badge className="bg-ink-700/70 px-1.5 py-0 text-[10px] text-ink-300">Você</Badge>}</div><div className="mt-0.5 break-all text-[11px] text-ink-500">{op.email}{op.username ? ` · @${op.username}` : ''}</div><div className="mt-2 flex flex-wrap gap-1.5"><Badge className={op.role === 'owner' || op.role === 'admin' ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-sky-500/20 bg-sky-500/10 text-sky-300'}>{ROLE_LABELS[op.role] || op.role}</Badge><Badge className={op.status === 'active' ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-red-500/20 bg-red-500/10 text-red-300'}>{op.status === 'active' ? 'Ativo' : 'Inativo'}</Badge>{op.online && <Badge className="border border-brand-500/20 bg-brand-500/10 text-brand-300">Online</Badge>}</div></div></div>
                  <div className="mt-3 flex gap-2"><Button size="sm" variant="secondary" disabled={locked} onClick={() => openEdit(op)}><Pencil size={13} /> Editar</Button><Button size="sm" variant="secondary" loading={busy === op.id} disabled={locked || (op.is_platform_admin && !self)} onClick={() => void resetPassword(op)}><KeyRound size={13} /> Senha</Button>{!self && <Button size="sm" variant="ghost" className="text-red-300" disabled={locked} onClick={() => void remove(op)}><Trash2 size={13} /></Button>}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'invitations' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <div className="surface h-fit p-4 sm:p-5">
            <h2 className="font-display text-sm font-semibold text-ink-100">Convidar para esta empresa</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">Gere um link seguro de convite (válido por 7 dias). Se o SMTP estiver configurado, o convite também é enviado por e-mail.</p>
            {!data.smtp_configured && <Notice tone="info" className="mt-3">SMTP não configurado neste servidor. Copie o link gerado e envie para a pessoa por outro canal.</Notice>}
            <div className="mt-4 space-y-4">
              {invError && <Notice tone="danger">{invError}</Notice>}
              <Field label="E-mail do convidado"><Input type="email" value={invForm.email} onChange={(e) => setInvForm((f) => ({ ...f, email: e.target.value }))} placeholder="pessoa@empresa.com" /></Field>
              <Field label="Nome (opcional)"><Input value={invForm.name} onChange={(e) => setInvForm((f) => ({ ...f, name: e.target.value }))} placeholder="Nome do convidado" maxLength={120} /></Field>
              <Field label="Perfil de acesso"><Select value={invForm.role} onChange={(e) => setInvForm((f) => ({ ...f, role: e.target.value, permissions: defaultsFor(e.target.value) }))}>{['operator', 'supervisor', 'admin'].map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></Field>
              <div><span className="label">Permissões</span><PermissionPicker permissions={permissions} value={invForm.permissions} onChange={(v) => setInvForm((f) => ({ ...f, permissions: v }))} /></div>
              <Button className="w-full" onClick={() => void sendInvite()} loading={invSending}><Send size={15} /> Gerar convite</Button>
              {invResult && (
                <div className="rounded-2xl border border-brand-500/25 bg-brand-500/[.06] p-3.5">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-brand-200"><CheckCircle2 size={15} /> Convite gerado para {invResult.email}</div>
                  <CopyField value={invResult.invite_url} />
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-400">{invResult.email_sent ? 'O e-mail de convite foi enviado pelo SMTP configurado.' : 'E-mail não enviado (SMTP ausente). Envie o link acima para a pessoa.'} O link não será exibido novamente.</p>
                </div>
              )}
            </div>
          </div>
          <div className="surface overflow-hidden">
            <div className="border-b border-ink-800 px-4 py-3.5"><h2 className="font-display text-sm font-semibold text-ink-100">Convites pendentes</h2><p className="mt-0.5 text-[11px] text-ink-500">Aceitos e expirados não aparecem aqui.</p></div>
            {data.invitations.length === 0 ? <EmptyState icon={Mail} title="Nenhum convite pendente" description="Os convites gerados ao lado aparecem aqui até serem aceitos, cancelados ou expirarem." /> : (
              <div className="divide-y divide-ink-800/70">
                {data.invitations.map((inv: any) => (
                  <div key={inv.id} className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0"><div className="truncate text-sm font-medium text-ink-100">{inv.name || inv.email}</div><div className="mt-0.5 truncate text-[11px] text-ink-500">{inv.email} · {ROLE_LABELS[inv.role] || inv.role}</div><div className="mt-1 flex items-center gap-1 text-[10px] text-ink-500"><Clock size={11} /> Expira em {formatDateTime(inv.expires_at)}</div></div>
                    <Button size="sm" variant="ghost" className="self-start text-red-300 hover:bg-red-500/10 sm:self-center" loading={busy === inv.id} onClick={() => void cancelInvite(inv)}><Trash2 size={13} /> Cancelar</Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-ink-800 px-4 py-3.5"><div><h2 className="font-display text-sm font-semibold text-ink-100">Registro de atividades</h2><p className="mt-0.5 text-[11px] text-ink-500">Últimas 150 ações administrativas e de autenticação desta empresa.</p></div><Button size="sm" variant="secondary" onClick={() => void loadAudit()} loading={auditLoading}><RefreshCw size={14} /> Atualizar</Button></div>
          {auditLoading && audit.length === 0 ? <LoadingState label="Carregando atividades..." /> : auditError && audit.length === 0 ? <ErrorState message={auditError} onRetry={() => void loadAudit()} /> : audit.length === 0 ? <EmptyState icon={History} title="Nenhuma atividade registrada" /> : (
            <div className="divide-y divide-ink-800/70">
              {audit.map((a) => (
                <div key={a.id} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                  <div className="w-36 shrink-0 text-[11px] text-ink-500">{formatDateTime(a.created_at)}</div>
                  <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-ink-100">{a.user_name || 'Sistema'}</span><code className="rounded-md bg-ink-800 px-1.5 py-0.5 text-[10px] text-brand-300">{a.action}</code>{a.entity && <span className="text-[10px] text-ink-500">{a.entity}</span>}</div>{a.detail && <div className="mt-1 break-words text-[11px] leading-relaxed text-ink-400">{typeof a.detail === 'string' ? a.detail : JSON.stringify(a.detail)}</div>}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modal criar operador */}
      <Modal open={createOpen} onClose={() => { if (!creating) setCreateOpen(false); }} title="Novo operador" description="A conta é criada diretamente com a senha informada ou uma senha temporária gerada pelo sistema." size="xl"
        footer={<><Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>Cancelar</Button><Button onClick={() => void create()} loading={creating}>Criar operador</Button></>}>
        <div className="space-y-4">
          {createError && <Notice tone="danger">{createError}</Notice>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Nome completo"><Input value={createForm.name} onChange={(e) => setCreateForm((f) => ({ ...f, name: e.target.value }))} placeholder="Nome do operador" maxLength={120} /></Field>
            <Field label="E-mail"><Input type="email" value={createForm.email} onChange={(e) => setCreateForm((f) => ({ ...f, email: e.target.value }))} placeholder="pessoa@empresa.com" /></Field>
            <Field label="Nome de usuário (opcional)" hint="3 a 30 caracteres: letras, números, ponto, hífen ou sublinhado."><Input value={createForm.username} onChange={(e) => setCreateForm((f) => ({ ...f, username: e.target.value }))} placeholder="gerado pelo e-mail se vazio" /></Field>
            <Field label="Senha inicial (opcional)" hint="Mínimo de 4 caracteres. Se vazio, geramos uma senha temporária."><Input type="text" value={createForm.password} onChange={(e) => setCreateForm((f) => ({ ...f, password: e.target.value }))} placeholder="Deixe vazio para gerar" autoComplete="new-password" /></Field>
            <Field label="Perfil de acesso" className="sm:col-span-2"><Select value={createForm.role} onChange={(e) => setCreateForm((f) => ({ ...f, role: e.target.value, permissions: defaultsFor(e.target.value) }))}>{roleOptions(data.can_manage_owners).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></Field>
          </div>
          <div><div className="mb-2 text-xs font-semibold text-ink-200">Permissões configuráveis</div><PermissionPicker permissions={permissions} value={createForm.permissions} onChange={(v) => setCreateForm((f) => ({ ...f, permissions: v }))} /></div>
        </div>
      </Modal>

      {/* Modal editar operador */}
      <Modal open={Boolean(editTarget)} onClose={() => { if (!editSaving) setEditTarget(null); }} title={`Editar ${editTarget?.name || 'operador'}`} description="Alterações de perfil e permissões valem imediatamente. Ao desativar ou trocar o perfil, as sessões abertas desta empresa são encerradas." size="xl"
        footer={<><Button variant="secondary" onClick={() => setEditTarget(null)} disabled={editSaving}>Cancelar</Button><Button onClick={() => void saveEdit()} loading={editSaving}>Salvar alterações</Button></>}>
        {editTarget && (
          <div className="space-y-4">
            {editError && <Notice tone="danger">{editError}</Notice>}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Perfil de acesso" hint={editTarget.user_id === me?.user.id ? 'Você não pode alterar o próprio perfil.' : undefined}><Select value={editForm.role} disabled={editTarget.user_id === me?.user.id} onChange={(e) => setEditForm((f) => ({ ...f, role: e.target.value, permissions: defaultsFor(e.target.value) }))}>{roleOptions(data.can_manage_owners).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></Field>
              <Field label="Status da conta nesta empresa" hint={editTarget.user_id === me?.user.id ? 'Você não pode desativar a própria conta.' : 'Inativo não acessa esta empresa.'}><Select value={editForm.status} disabled={editTarget.user_id === me?.user.id} onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}><option value="active">Ativo</option><option value="inactive">Inativo</option></Select></Field>
            </div>
            <div><div className="mb-2 text-xs font-semibold text-ink-200">Permissões efetivas</div><PermissionPicker permissions={permissions} value={editForm.permissions} onChange={(v) => setEditForm((f) => ({ ...f, permissions: v }))} /></div>
          </div>
        )}
      </Modal>

      {/* Modal credenciais geradas */}
      <Modal open={Boolean(creds)} onClose={() => setCreds(null)} title={creds?.title || 'Credenciais'} description="Por segurança, a senha temporária é exibida apenas uma vez. Copie e entregue à pessoa por um canal seguro." size="md" footer={<Button onClick={() => setCreds(null)}>Entendi, fechar</Button>}>
        {creds && (
          <div className="space-y-4">
            <Notice tone="warning"><b>{creds.name}</b> deverá trocar a senha no primeiro acesso. A senha não fica armazenada em texto puro: apenas o hash seguro é salvo.</Notice>
            <div><span className="label">Nome de usuário</span><CopyField value={creds.username} /></div>
            <div><span className="label">Senha temporária</span><CopyField value={creds.password} /></div>
            <div className="flex items-start gap-2 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3 text-[11px] leading-relaxed text-ink-400"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-brand-400" /><span>No primeiro login, o sistema pede a troca obrigatória da senha antes de liberar o ambiente.</span></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
