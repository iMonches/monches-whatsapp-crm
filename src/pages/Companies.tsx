import { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Ban, Building2, CheckCircle2, MessageCircle, Plus, RefreshCw, ShieldCheck, Users, Wifi } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/toast';
import { Badge, Button, CopyField, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader } from '../components/ui';
import { formatDate, formatNumber } from '../lib/format';

export default function CompaniesPage() {
  const { me, refresh, isPlatformAdmin } = useAuth(); const toast = useToast();
  const [items, setItems] = useState<any[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [busy, setBusy] = useState(''); const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState({ name: '', owner_name: '', owner_email: '', owner_username: '', owner_password: '' });
  const [creating, setCreating] = useState(false); const [formError, setFormError] = useState('');
  const [creds, setCreds] = useState<{ name: string; email: string; username: string; temporary_password: string | null } | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try { const d = await api<{ items: any[] }>('/api/orgs'); setItems(d.items); setError(''); }
    catch (e) { if (!silent) setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openNew = () => { setForm({ name: '', owner_name: '', owner_email: '', owner_username: '', owner_password: '' }); setFormError(''); setNewOpen(true); };

  const switchTo = async (org: any) => {
    if (org.id === me?.active_org.id) return;
    setBusy(org.id);
    try { await api('/api/auth/switch-org', { method: 'POST', json: { org_id: org.id } }); await refresh(); toast.success(`Agora você está em ${org.name}.`); window.location.assign('/'); }
    catch (e) { toast.error(errorMessage(e)); setBusy(''); }
  };
  const toggleStatus = async (org: any) => {
    const next = org.status === 'active' ? 'suspended' : 'active';
    if (next === 'suspended' && !window.confirm(`Suspender "${org.name}"? Todos os usuários da empresa perdem o acesso até a reativação. Os dados são preservados.`)) return;
    setBusy(org.id);
    try { await api(`/api/orgs/${org.id}`, { method: 'PATCH', json: { status: next } }); toast.success(next === 'active' ? 'Empresa reativada.' : 'Empresa suspensa.'); await load(true); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };
  const create = async () => {
    setFormError('');
    if (form.name.trim().length < 2) { setFormError('Informe o nome da empresa.'); return; }
    if (form.owner_email.trim() && form.owner_name.trim().length < 2) { setFormError('Informe o nome completo do responsável pelo novo acesso.'); return; }
    setCreating(true);
    try {
      const d = await api<{ organization: any; owner: any }>('/api/orgs', {
        method: 'POST',
        json: {
          name: form.name.trim(),
          owner_email: form.owner_email.trim() || undefined,
          owner_name: form.owner_name.trim() || undefined,
          owner_username: form.owner_username.trim() || undefined,
          owner_password: form.owner_password || undefined,
        },
      });
      setNewOpen(false);
      setForm({ name: '', owner_name: '', owner_email: '', owner_username: '', owner_password: '' });
      await load(true);
      if (d.owner) setCreds(d.owner);
      else toast.success('Empresa criada com categorias, funil, horários e agente de IA padrão.');
    } catch (e) { setFormError(errorMessage(e)); } finally { setCreating(false); }
  };

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Building2} title="Empresas" subtitle="Crie ambientes independentes, defina o responsável pelo acesso, ative ou suspenda empresas. Cada empresa tem dados, WhatsApp, IA e equipe completamente isolados." actions={<><Button variant="secondary" size="sm" onClick={() => void load(true)}><RefreshCw size={14} /> Atualizar</Button><Button size="sm" onClick={openNew}><Plus size={15} /> Nova empresa</Button></>} />

      <Notice tone="info" className="mb-5"><b>Como funciona o acesso independente:</b> ao criar uma empresa, informe nome e e-mail do responsável. Se o e-mail ainda não existir, criamos na hora o login independente dessa pessoa (administradora principal da própria empresa). Ela entra com esse login, conecta o próprio WhatsApp, cria funcionários, supervisores e administradores, sem usar o seu número.</Notice>

      {loading && items.length === 0 ? <div className="surface"><LoadingState label="Carregando empresas..." /></div> : error && items.length === 0 ? <div className="surface"><ErrorState message={error} onRetry={() => void load()} /></div> : items.length === 0 ? <div className="surface"><EmptyState icon={Building2} title="Nenhuma empresa cadastrada" /></div> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {items.map((o) => {
            const active = o.status === 'active'; const isCurrent = o.id === me?.active_org.id; const working = busy === o.id;
            return (
              <div key={o.id} className="surface flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-brand-500/20 bg-brand-500/10 text-brand-300"><Building2 size={20} /></div><div className="min-w-0"><h3 className="truncate font-display text-base font-semibold text-ink-50">{o.name}</h3><div className="mt-0.5 text-[11px] text-ink-500">/{o.slug} · criada em {formatDate(o.created_at)}</div></div></div>
                  <Badge className={active ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-amber-500/20 bg-amber-500/10 text-amber-300'}>{active ? 'Ativa' : 'Suspensa'}</Badge>
                </div>
                {typeof o.members === 'number' && (
                  <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                    {[{ icon: Users, label: 'Equipe', v: o.members }, { icon: MessageCircle, label: 'Conversas', v: o.conversations }, { icon: Users, label: 'Contatos', v: o.contacts }, { icon: Wifi, label: 'Números', v: o.instances }].map((s) => (
                      <div key={s.label} className="rounded-xl border border-ink-700/50 bg-ink-900/40 px-2 py-2.5"><s.icon size={14} className="mx-auto mb-1 text-ink-400" /><div className="text-sm font-semibold text-ink-100">{formatNumber(s.v)}</div><div className="text-[10px] text-ink-500">{s.label}</div></div>
                    ))}
                  </div>
                )}
                <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-800 pt-4">
                  {isCurrent ? <Badge className="border border-brand-500/20 bg-brand-500/10 px-3 py-1.5 text-brand-300"><CheckCircle2 size={12} /> Empresa em uso</Badge> : <Button size="sm" variant="secondary" loading={working} onClick={() => void switchTo(o)}><ArrowRightLeft size={14} /> Acessar ambiente</Button>}
                  {!isCurrent && <Button size="sm" variant={active ? 'ghost' : 'success'} className={active ? 'text-amber-300 hover:bg-amber-500/10' : ''} loading={working} onClick={() => void toggleStatus(o)}>{active ? <><Ban size={14} /> Suspender</> : <><CheckCircle2 size={14} /> Reativar</>}</Button>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={newOpen} onClose={() => { if (!creating) setNewOpen(false); }} title="Nova empresa" description="Crie a empresa e o acesso independente do responsável em um passo. O ambiente já nasce com categorias, funil comercial, horário comercial e agente de IA configurados." size="md"
        footer={<><Button variant="secondary" onClick={() => setNewOpen(false)} disabled={creating}>Cancelar</Button><Button onClick={() => void create()} loading={creating}>Criar empresa</Button></>}>
        <div className="space-y-4">
          {formError && <Notice tone="danger">{formError}</Notice>}
          <Field label="Nome da empresa"><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ex.: Filial Campinas" autoFocus maxLength={120} /></Field>
          <div className="rounded-2xl border border-ink-700/60 bg-ink-900/40 p-3.5">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-ink-100"><ShieldCheck size={15} className="text-brand-400" /> Acesso independente do responsável</div>
            {!isPlatformAdmin && <p className="mb-3 text-[11px] leading-relaxed text-ink-400">Se deixar o e-mail vazio, o novo ambiente ficará vinculado ao seu acesso atual.</p>}
            <div className="space-y-3">
              <Field label="E-mail do responsável" hint="Se já existir conta com este e-mail, ela recebe o perfil de administrador principal da nova empresa. Se não existir, a conta é criada agora."><Input type="email" value={form.owner_email} onChange={(e) => setForm((f) => ({ ...f, owner_email: e.target.value }))} placeholder="responsavel@empresa.com" /></Field>
              {form.owner_email.trim() && (
                <>
                  <Field label="Nome completo do responsável"><Input value={form.owner_name} onChange={(e) => setForm((f) => ({ ...f, owner_name: e.target.value }))} placeholder="Nome de quem vai administrar a empresa" maxLength={120} /></Field>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Usuário (opcional)" hint="Gerado pelo e-mail se vazio."><Input value={form.owner_username} onChange={(e) => setForm((f) => ({ ...f, owner_username: e.target.value }))} placeholder="usuario.login" /></Field>
                    <Field label="Senha inicial (opcional)" hint="Mínimo 4 caracteres. Se vazio, geramos uma temporária."><Input type="text" value={form.owner_password} onChange={(e) => setForm((f) => ({ ...f, owner_password: e.target.value }))} placeholder="Deixe vazio para gerar" autoComplete="new-password" /></Field>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(creds)} onClose={() => setCreds(null)} title="Acesso independente criado" description="Entregue estes dados ao responsável. Por segurança, a senha temporária é exibida apenas uma vez." size="md" footer={<Button onClick={() => setCreds(null)}>Entendi, fechar</Button>}>
        {creds && (
          <div className="space-y-4">
            <Notice tone={creds.temporary_password ? 'warning' : 'success'}>
              <b>{creds.name}</b> agora é administrador(a) principal da nova empresa. No primeiro acesso com senha temporária, o sistema pede a troca da senha.
            </Notice>
            <div><span className="label">E-mail</span><CopyField value={creds.email} /></div>
            <div><span className="label">Nome de usuário</span><CopyField value={creds.username} /></div>
            {creds.temporary_password && <div><span className="label">Senha temporária</span><CopyField value={creds.temporary_password} /></div>}
            <div className="flex items-start gap-2 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3 text-[11px] leading-relaxed text-ink-400"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-brand-400" /><span>Essa pessoa verá o sistema completo dentro da própria empresa: conversas, WhatsApp, IA, CRM, disparos, operadores (funcionários, supervisores e administradores) e configurações. Os dados ficam isolados dos seus.</span></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
