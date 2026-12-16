import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Bell, BellRing, Bot, Building2, CheckCircle2, Clock, KeyRound, Plug, Plus, RefreshCw, Save, ShieldCheck, Trash2, Wifi, Zap,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/toast';
import { Badge, Button, CopyField, EmptyState, ErrorState, Field, Input, LoadingState, Notice, PageHeader, Select, Tabs, Textarea, Toggle } from '../components/ui';
import { cn, formatDateTime, relativeTime, WA_STATUS } from '../lib/format';

const WEEKDAYS = [
  { day: 1, label: 'Segunda-feira', short: 'Seg' }, { day: 2, label: 'Terça-feira', short: 'Ter' }, { day: 3, label: 'Quarta-feira', short: 'Qua' },
  { day: 4, label: 'Quinta-feira', short: 'Qui' }, { day: 5, label: 'Sexta-feira', short: 'Sex' }, { day: 6, label: 'Sábado', short: 'Sáb' }, { day: 0, label: 'Domingo', short: 'Dom' },
];
const TIMEZONES = ['America/Sao_Paulo', 'America/Manaus', 'America/Belem', 'America/Fortaleza', 'America/Recife', 'America/Cuiaba', 'America/Porto_Velho', 'America/Rio_Branco', 'America/Argentina/Buenos_Aires', 'America/Montevideo', 'America/Santiago', 'America/Bogota', 'America/Lima', 'America/Caracas', 'America/Mexico_City', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/Lisbon', 'Europe/Madrid', 'Europe/London', 'Europe/Paris', 'UTC'];

export default function SettingsPage() {
  const { me, can } = useAuth(); const toast = useToast(); const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') || 'company';
  const tab = ['company', 'hours', 'quick', 'notifications', 'security', 'integrations'].includes(tabParam) ? tabParam : 'company';
  const setTab = (k: string) => { const next = new URLSearchParams(params); if (k === 'company') next.delete('tab'); else next.set('tab', k); setParams(next, { replace: true }); };

  const [data, setData] = useState<any>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [companyName, setCompanyName] = useState(''); const [timezone, setTimezone] = useState('America/Sao_Paulo'); const [outMsg, setOutMsg] = useState(''); const [savingCompany, setSavingCompany] = useState(false);
  const [hours, setHours] = useState<any[]>([]); const [savingHours, setSavingHours] = useState(false);
  const [holidays, setHolidays] = useState<any[]>([]); const [holidayForm, setHolidayForm] = useState({ date: '', name: '' }); const [savingHoliday, setSavingHoliday] = useState(false);
  const [quickReplies, setQuickReplies] = useState<any[]>([]); const [quickForm, setQuickForm] = useState({ shortcut: '', content: '' }); const [savingQuick, setSavingQuick] = useState(false); const [quickError, setQuickError] = useState('');
  const [notifs, setNotifs] = useState<any[]>([]); const [unread, setUnread] = useState(0); const [notifLoading, setNotifLoading] = useState(false);
  const [perm, setPerm] = useState<string>(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const [pwd, setPwd] = useState({ current: '', next: '', confirm: '' }); const [pwdError, setPwdError] = useState(''); const [savingPwd, setSavingPwd] = useState(false);

  const fill = (d: any) => {
    setData(d); setCompanyName(d.organization.name); setTimezone(d.timezone || 'America/Sao_Paulo'); setOutMsg(d.out_of_hours_message || '');
    setHours(WEEKDAYS.map((w) => { const r = (d.business_hours || []).find((h: any) => h.day_of_week === w.day); return r ? { day_of_week: w.day, is_open: Boolean(r.is_open), open_time: r.open_time || '08:00', close_time: r.close_time || '18:00', break_start: r.break_start || '', break_end: r.break_end || '' } : { day_of_week: w.day, is_open: false, open_time: '08:00', close_time: '18:00', break_start: '', break_end: '' }; }));
    setHolidays(d.holidays || []); setQuickReplies(d.quick_replies || []);
  };
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try { const d = await api('/api/settings'); fill(d); setError(''); }
    catch (e) { if (!silent) setError(errorMessage(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const loadNotifs = useCallback(async () => {
    setNotifLoading(true);
    try { const d = await api<{ items: any[]; unread: number }>('/api/notifications'); setNotifs(d.items); setUnread(d.unread); } catch { /* mantém */ } finally { setNotifLoading(false); }
  }, []);
  useEffect(() => { if (tab === 'notifications') { void loadNotifs(); setPerm(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'); } }, [tab, loadNotifs]);

  const saveCompany = async () => {
    if (!data) return; if (companyName.trim().length < 2) { toast.error('Informe o nome da empresa.'); return; }
    setSavingCompany(true);
    try {
      if (companyName.trim() !== data.organization.name) await api('/api/settings/company', { method: 'PATCH', json: { name: companyName.trim() } });
      await api('/api/settings/general', { method: 'PUT', json: { timezone, out_of_hours_message: outMsg } });
      toast.success('Configurações da empresa salvas. O novo horário e fuso valem para os próximos atendimentos.'); await load(true);
    } catch (e) { toast.error(errorMessage(e)); } finally { setSavingCompany(false); }
  };
  const setHour = (day: number, key: string, value: any) => setHours((hs) => hs.map((h) => h.day_of_week === day ? { ...h, [key]: value } : h));
  const saveHours = async () => {
    setSavingHours(true);
    try { const d = await api<{ business_hours: any[] }>('/api/business-hours', { method: 'PUT', json: { hours } }); toast.success('Horário de funcionamento atualizado.'); setData((x: any) => x ? { ...x, business_hours: d.business_hours } : x); }
    catch (e) { toast.error(errorMessage(e)); } finally { setSavingHours(false); }
  };
  const addHoliday = async () => {
    if (!holidayForm.date || holidayForm.name.trim().length < 2) { toast.error('Informe a data e o nome do feriado.'); return; }
    setSavingHoliday(true);
    try { const d = await api<{ holiday: any }>('/api/holidays', { method: 'POST', json: holidayForm }); setHolidays((hs) => [...hs, d.holiday].sort((a, b) => a.date.localeCompare(b.date))); setHolidayForm({ date: '', name: '' }); toast.success('Feriado cadastrado. Nesse dia o expediente fica fechado e a IA segue atendendo.'); }
    catch (e) { toast.error(errorMessage(e)); } finally { setSavingHoliday(false); }
  };
  const removeHoliday = async (h: any) => {
    if (!window.confirm(`Remover o feriado "${h.name}"?`)) return;
    try { await api(`/api/holidays/${h.id}`, { method: 'DELETE' }); setHolidays((hs) => hs.filter((x) => x.id !== h.id)); toast.success('Feriado removido.'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const addQuick = async () => {
    setQuickError('');
    if (!quickForm.shortcut.trim() || !quickForm.content.trim()) { setQuickError('Informe o atalho e o conteúdo.'); return; }
    setSavingQuick(true);
    try { const d = await api<{ quick_reply: any }>('/api/quick-replies', { method: 'POST', json: quickForm }); setQuickReplies((q) => [...q, d.quick_reply].sort((a, b) => a.shortcut.localeCompare(b.shortcut))); setQuickForm({ shortcut: '', content: '' }); toast.success('Resposta rápida criada. Já está disponível no compositor das conversas.'); }
    catch (e) { setQuickError(errorMessage(e)); } finally { setSavingQuick(false); }
  };
  const removeQuick = async (q: any) => {
    if (!window.confirm(`Excluir a resposta rápida /${q.shortcut}?`)) return;
    try { await api(`/api/quick-replies/${q.id}`, { method: 'DELETE' }); setQuickReplies((qs) => qs.filter((x) => x.id !== q.id)); toast.success('Resposta rápida excluída.'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const enablePush = async () => {
    if (typeof Notification === 'undefined') { toast.error('Este navegador não suporta notificações.'); return; }
    try {
      const p = await Notification.requestPermission(); setPerm(p);
      if (p === 'granted') {
        toast.success('Notificações do navegador ativadas neste dispositivo.');
        try {
          const reg = await navigator.serviceWorker?.ready;
          if (reg) await reg.showNotification('Monches WhatsApp CRM', { body: 'Você receberá avisos de novas mensagens, transferências e falhas de integração.', icon: '/icon.svg', badge: '/icon.svg', tag: 'monches-test' });
          else new Notification('Monches WhatsApp CRM', { body: 'Você receberá avisos de novas mensagens, transferências e falhas de integração.', icon: '/icon.svg' });
        } catch { /* alguns navegadores bloqueiam o teste direto */ }
      } else toast.info('Permissão não concedida. Você pode ativar depois nas configurações do navegador.');
    } catch { toast.error('Não foi possível solicitar a permissão de notificações.'); }
  };
  const readAll = async () => { try { await api('/api/notifications/read-all', { method: 'POST', json: {} }); await loadNotifs(); toast.success('Notificações marcadas como lidas.'); } catch (e) { toast.error(errorMessage(e)); } };
  const changePwd = async () => {
    setPwdError('');
    if (!pwd.current || !pwd.next) { setPwdError('Preencha a senha atual e a nova senha.'); return; }
    if (pwd.next.length < 4) { setPwdError('A nova senha deve ter pelo menos 4 caracteres.'); return; }
    if (pwd.next !== pwd.confirm) { setPwdError('A confirmação não coincide com a nova senha.'); return; }
    setSavingPwd(true);
    try { await api('/api/auth/change-password', { method: 'POST', json: { current_password: pwd.current, new_password: pwd.next } }); setPwd({ current: '', next: '', confirm: '' }); toast.success('Senha alterada. As outras sessões foram encerradas.'); }
    catch (e) { setPwdError(errorMessage(e)); } finally { setSavingPwd(false); }
  };

  const tabs = useMemo(() => [
    { key: 'company', label: 'Empresa', icon: Building2 }, { key: 'hours', label: 'Horário de funcionamento', icon: Clock }, { key: 'quick', label: 'Respostas rápidas', icon: Zap },
    { key: 'notifications', label: 'Notificações', icon: Bell }, { key: 'security', label: 'Segurança', icon: ShieldCheck }, { key: 'integrations', label: 'Integrações', icon: Plug },
  ], []);

  if (loading) return <LoadingState label="Carregando configurações..." />;
  if (error && !data) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!data) return null;

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Building2} title="Configurações" subtitle="Ajuste o perfil da empresa, horários, respostas rápidas, notificações, segurança e integrações. WhatsApp, IA, categorias, operadores e automações têm módulos próprios no menu." actions={<Button variant="secondary" size="sm" onClick={() => void load(true)}><RefreshCw size={14} /> Atualizar</Button>} />
      <Tabs items={tabs} value={tab} onChange={setTab} className="mb-5 w-fit max-w-full" />

      {tab === 'company' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="surface p-4 sm:p-6">
            <h2 className="font-display text-base font-semibold text-ink-100">Perfil da empresa</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">O nome aparece na plataforma e no contexto da IA. O fuso horário e a mensagem fora do expediente valem para todas as automações e atendimentos desta empresa.</p>
            <div className="mt-5 space-y-4">
              <Field label="Nome da empresa"><Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} maxLength={120} /></Field>
              <Field label="Fuso horário (IANA)" hint="Usado para horário comercial, feriados e registro de data/hora no contexto da IA."><Input list="tz-list" value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="America/Sao_Paulo" /><datalist id="tz-list">{TIMEZONES.map((tz) => <option key={tz} value={tz} />)}</datalist></Field>
              <Field label="Mensagem fora do horário comercial" hint="Enviada automaticamente quando uma conversa é transferida para humano fora do expediente. A IA continua atendendo normalmente fora do horário."><Textarea rows={4} value={outMsg} onChange={(e) => setOutMsg(e.target.value)} maxLength={1200} placeholder="Olá! Nosso atendimento humano funciona de segunda a sexta, das 08h às 18h..." /></Field>
              <div className="flex justify-end border-t border-ink-800 pt-4"><Button onClick={() => void saveCompany()} loading={savingCompany}><Save size={15} /> Salvar configurações</Button></div>
            </div>
          </div>
          <div className="space-y-4">
            <div className="surface p-4 sm:p-5">
              <h3 className="font-display text-sm font-semibold text-ink-100">Identificação do ambiente</h3>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-2"><dt className="text-ink-400">Nome</dt><dd className="text-right font-medium text-ink-100">{data.organization.name}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-ink-400">Endereço (slug)</dt><dd className="font-mono text-ink-200">/{data.organization.slug}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-ink-400">Status</dt><dd><Badge className={data.organization.status === 'active' ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-amber-500/20 bg-amber-500/10 text-amber-300'}>{data.organization.status === 'active' ? 'Ativa' : 'Suspensa'}</Badge></dd></div>
                <div className="flex justify-between gap-2"><dt className="text-ink-400">Criada em</dt><dd className="text-ink-200">{formatDateTime(data.organization.created_at)}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-ink-400">Seu perfil</dt><dd className="text-ink-200">{me?.user.is_platform_admin ? 'Administrador principal' : me?.active_org.role_label}</dd></div>
              </dl>
            </div>
            <div className="surface p-4 sm:p-5">
              <h3 className="font-display text-sm font-semibold text-ink-100">Atalhos dos outros módulos</h3>
              <div className="mt-3 grid grid-cols-1 gap-2">
                {can('whatsapp.manage') && <Link to="/whatsapp" className="flex items-center justify-between rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2.5 text-xs text-ink-200 transition hover:border-brand-500/30"><span className="flex items-center gap-2"><Wifi size={14} className="text-brand-400" /> WhatsApp <span className="text-ink-500">({data.counts.whatsapp})</span></span><span className="text-brand-300">Abrir →</span></Link>}
                {can('ai.manage') && <Link to="/ia" className="flex items-center justify-between rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2.5 text-xs text-ink-200 transition hover:border-brand-500/30"><span className="flex items-center gap-2"><Bot size={14} className="text-brand-400" /> Inteligência artificial</span><span className="text-brand-300">Abrir →</span></Link>}
                <Link to="/categorias" className="flex items-center justify-between rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2.5 text-xs text-ink-200 transition hover:border-brand-500/30"><span> Categorias <span className="text-ink-500">({data.counts.categories})</span></span><span className="text-brand-300">Abrir →</span></Link>
                <Link to="/operadores" className="flex items-center justify-between rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2.5 text-xs text-ink-200 transition hover:border-brand-500/30"><span> Operadores e permissões <span className="text-ink-500">({data.counts.operators})</span></span><span className="text-brand-300">Abrir →</span></Link>
                <Link to="/automacoes" className="flex items-center justify-between rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2.5 text-xs text-ink-200 transition hover:border-brand-500/30"><span> Automações <span className="text-ink-500">({data.counts.automations})</span></span><span className="text-brand-300">Abrir →</span></Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'hours' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
          <div className="surface p-4 sm:p-6">
            <h2 className="font-display text-base font-semibold text-ink-100">Horário de funcionamento</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">Define quando há atendimento humano. A IA atende 24h; fora do expediente, ao transferir para humano, o cliente recebe a mensagem configurada e a conversa fica aguardando.</p>
            <div className="mt-5 space-y-2.5">
              {WEEKDAYS.map((w) => {
                const h = hours.find((x) => x.day_of_week === w.day) || { is_open: false, open_time: '08:00', close_time: '18:00', break_start: '', break_end: '' };
                return (
                  <div key={w.day} className={cn('rounded-2xl border p-3.5 transition', h.is_open ? 'border-ink-700/70 bg-ink-900/40' : 'border-ink-800/60 bg-ink-900/20')}>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
                      <div className="flex w-36 shrink-0 items-center gap-2.5"><Toggle checked={Boolean(h.is_open)} onChange={(v) => setHour(w.day, 'is_open', v)} label={`Aberto em ${w.label}`} /><span className={cn('text-xs font-semibold', h.is_open ? 'text-ink-100' : 'text-ink-500')}>{w.label}</span></div>
                      {h.is_open ? (
                        <div className="flex flex-1 flex-wrap items-end gap-2.5">
                          <label className="flex items-center gap-1.5 text-[11px] text-ink-400">Abre <input type="time" value={h.open_time} onChange={(e) => setHour(w.day, 'open_time', e.target.value)} className="field w-[104px] px-2 py-1.5 text-xs" /></label>
                          <label className="flex items-center gap-1.5 text-[11px] text-ink-400">Fecha <input type="time" value={h.close_time} onChange={(e) => setHour(w.day, 'close_time', e.target.value)} className="field w-[104px] px-2 py-1.5 text-xs" /></label>
                          <label className="flex items-center gap-1.5 text-[11px] text-ink-400">Intervalo <input type="time" value={h.break_start || ''} onChange={(e) => setHour(w.day, 'break_start', e.target.value)} className="field w-[104px] px-2 py-1.5 text-xs" /></label>
                          <span className="pb-2 text-[11px] text-ink-500">até</span>
                          <input type="time" value={h.break_end || ''} onChange={(e) => setHour(w.day, 'break_end', e.target.value)} aria-label={`Fim do intervalo de ${w.label}`} className="field w-[104px] px-2 py-1.5 text-xs" />
                        </div>
                      ) : <span className="text-[11px] text-ink-500">Fechado — a IA continua atendendo e registra que o cliente aguarda humano.</span>}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-ink-800 pt-4"><span className="text-[11px] text-ink-500">Fuso horário atual: <b className="text-ink-300">{timezone}</b> (altere na aba Empresa). Intervalos vazios são ignorados.</span><Button onClick={() => void saveHours()} loading={savingHours}><Save size={15} /> Salvar horários</Button></div>
          </div>
          <div className="surface h-fit p-4 sm:p-5">
            <h2 className="font-display text-sm font-semibold text-ink-100">Feriados</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">Nestes dias o expediente fica fechado, mesmo que o dia da semana esteja marcado como aberto.</p>
            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Field label="Data"><input type="date" value={holidayForm.date} onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))} className="field py-2 text-xs" /></Field>
              <Field label="Nome do feriado"><Input value={holidayForm.name} onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ex.: Natal" maxLength={80} /></Field>
            </div>
            <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => void addHoliday()} loading={savingHoliday}><Plus size={14} /> Adicionar feriado</Button>
            <div className="mt-4 space-y-2 border-t border-ink-800 pt-4">
              {holidays.length === 0 ? <div className="text-xs text-ink-500">Nenhum feriado cadastrado.</div> : holidays.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-2 rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2.5"><div className="min-w-0"><div className="text-xs font-medium text-ink-100">{h.name}</div><div className="mt-0.5 text-[11px] text-ink-500">{h.date.split('-').reverse().join('/')}</div></div><Button size="icon" variant="ghost" className="text-red-300 hover:bg-red-500/10" aria-label={`Remover feriado ${h.name}`} onClick={() => void removeHoliday(h)}><Trash2 size={14} /></Button></div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'quick' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
          <div className="surface h-fit p-4 sm:p-5">
            <h2 className="font-display text-sm font-semibold text-ink-100">Nova resposta rápida</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">Aparecem no botão de raio no compositor das conversas. Use para saudações, endereço, horários e instruções frequentes.</p>
            <div className="mt-4 space-y-4">
              {quickError && <Notice tone="danger">{quickError}</Notice>}
              <Field label="Atalho" hint="2 a 30 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado. Sem a barra."><Input value={quickForm.shortcut} onChange={(e) => setQuickForm((f) => ({ ...f, shortcut: e.target.value.replace(/[^a-zA-Z0-9._-]/g, '').toLowerCase() }))} placeholder="saudacao" maxLength={30} /></Field>
              <Field label="Conteúdo da mensagem"><Textarea rows={4} value={quickForm.content} onChange={(e) => setQuickForm((f) => ({ ...f, content: e.target.value }))} placeholder="Olá! Tudo bem? Como posso ajudar você hoje?" maxLength={2000} /></Field>
              <Button className="w-full" onClick={() => void addQuick()} loading={savingQuick} disabled={!quickForm.shortcut || !quickForm.content}><Plus size={15} /> Criar resposta rápida</Button>
            </div>
          </div>
          <div className="surface overflow-hidden">
            <div className="border-b border-ink-800 px-4 py-3.5"><h2 className="font-display text-sm font-semibold text-ink-100">Respostas cadastradas <span className="text-xs font-normal text-ink-500">({quickReplies.length})</span></h2></div>
            {quickReplies.length === 0 ? <EmptyState icon={Zap} title="Nenhuma resposta rápida" description="Crie atalhos para agilizar o atendimento humano no Inbox e no celular." /> : (
              <div className="divide-y divide-ink-800/70">
                {quickReplies.map((q) => (
                  <div key={q.id} className="flex items-start justify-between gap-3 px-4 py-3.5"><div className="min-w-0"><div className="text-xs font-semibold text-brand-300">/{q.shortcut}</div><div className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-300">{q.content}</div><div className="mt-1.5 text-[10px] text-ink-500">Criada em {formatDateTime(q.created_at)}</div></div><Button size="icon" variant="ghost" className="shrink-0 text-red-300 hover:bg-red-500/10" aria-label={`Excluir resposta /${q.shortcut}`} onClick={() => void removeQuick(q)}><Trash2 size={15} /></Button></div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'notifications' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_330px]">
          <div className="surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-800 px-4 py-3.5"><div><h2 className="font-display text-sm font-semibold text-ink-100">Notificações internas</h2><p className="mt-0.5 text-[11px] text-ink-500">{unread} não lida(s) · atualizam em tempo real enquanto a plataforma está aberta.</p></div><div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => void loadNotifs()} loading={notifLoading}><RefreshCw size={14} /> Atualizar</Button><Button size="sm" variant="secondary" onClick={() => void readAll()} disabled={unread === 0}><CheckCircle2 size={14} /> Marcar todas como lidas</Button></div></div>
            {notifLoading && notifs.length === 0 ? <LoadingState label="Carregando notificações..." /> : notifs.length === 0 ? <EmptyState icon={Bell} title="Nenhuma notificação" description="Novas mensagens, clientes, transferências, quedas de conexão e falhas de automação ou IA geram avisos aqui." /> : (
              <div className="max-h-[60dvh] divide-y divide-ink-800/70 overflow-y-auto">
                {notifs.map((n) => (
                  <div key={n.id} className={cn('flex items-start gap-3 px-4 py-3.5', !n.read_at && 'bg-brand-500/[.035]')}><span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.read_at ? 'bg-ink-600' : 'bg-brand-400')} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-ink-100">{n.title}</span><span className="text-[10px] text-ink-500">{relativeTime(n.created_at)}</span>{n.user_id && <Badge className="bg-ink-800 px-1.5 py-0 text-[10px] text-ink-400">Pessoal</Badge>}</div>{n.body && <div className="mt-1 break-words text-xs leading-relaxed text-ink-400">{n.body}</div>}{n.link && <Link to={n.link} className="mt-1.5 inline-block text-[11px] font-medium text-brand-300 hover:text-brand-200">Abrir conversa →</Link>}</div></div>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-4">
            <div className="surface p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><BellRing size={16} className="text-brand-400" /> Notificações no celular e no computador</h3>
              <p className="mt-2 text-xs leading-relaxed text-ink-400">Ative para receber avisos do navegador neste dispositivo quando novas mensagens, transferências ou falhas de integração chegarem, inclusive com a aba em segundo plano. Em celulares, instale a plataforma na tela inicial para melhor suporte.</p>
              <div className="mt-3.5">
                {perm === 'granted' ? <Badge className="border border-brand-500/20 bg-brand-500/10 text-brand-300"><CheckCircle2 size={12} /> Ativadas neste dispositivo</Badge> : perm === 'denied' ? <Notice tone="warning">O navegador bloqueou as notificações para este site. Libere nas configurações do navegador e recarregue a página.</Notice> : perm === 'unsupported' ? <Notice tone="info">Este navegador não oferece a API de notificações.</Notice> : <Button onClick={() => void enablePush()}><BellRing size={15} /> Ativar notificações do navegador</Button>}
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-ink-500">As notificações chegam em tempo real enquanto o servidor e a plataforma estão ativos. Envio com o aplicativo totalmente fechado (Web Push agendado) depende de um serviço de push com chaves VAPID configuradas na hospedagem e não está ativo nesta instalação.</p>
            </div>
            <div className="surface p-4 sm:p-5">
              <h3 className="font-display text-sm font-semibold text-ink-100">Eventos que geram notificação</h3>
              <ul className="mt-2.5 grid grid-cols-1 gap-1.5 text-xs text-ink-300">
                {['Nova mensagem em conversa humana', 'Novo cliente', 'Atendimento transferido ou aguardando', 'Conversa atribuída a você', 'WhatsApp desconectado', 'Erro de integração com a NVIDIA ou WhatsApp', 'Falha em automação', 'Novo conhecimento aguardando aprovação'].map((x) => <li key={x} className="flex items-start gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-brand-400" />{x}</li>)}
              </ul>
            </div>
          </div>
        </div>
      )}

      {tab === 'security' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
          <div className="surface p-4 sm:p-6">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-ink-100"><KeyRound size={18} className="text-brand-400" /> Alterar minha senha</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">Ao alterar a senha, todas as suas outras sessões são encerradas. Esta sessão atual permanece ativa.</p>
            <div className="mt-5 max-w-md space-y-4">
              {pwdError && <Notice tone="danger">{pwdError}</Notice>}
              <Field label="Senha atual"><Input type="password" value={pwd.current} onChange={(e) => setPwd((p) => ({ ...p, current: e.target.value }))} autoComplete="current-password" /></Field>
              <Field label="Nova senha" hint="Mínimo de 4 caracteres."><Input type="password" value={pwd.next} onChange={(e) => setPwd((p) => ({ ...p, next: e.target.value }))} autoComplete="new-password" /></Field>
              <Field label="Confirmar nova senha"><Input type="password" value={pwd.confirm} onChange={(e) => setPwd((p) => ({ ...p, confirm: e.target.value }))} autoComplete="new-password" /></Field>
              <Button onClick={() => void changePwd()} loading={savingPwd}><Save size={15} /> Salvar nova senha</Button>
            </div>
            <div className="mt-6 border-t border-ink-800 pt-4">
              <h3 className="font-display text-sm font-semibold text-ink-100">Sessão e conta</h3>
              <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-xl border border-ink-700/60 bg-ink-900/40 p-3"><dt className="text-[10px] uppercase tracking-wider text-ink-500">Usuário</dt><dd className="mt-1 font-medium text-ink-100">{me?.user.username ? '@' + me.user.username : '—'}</dd></div>
                <div className="rounded-xl border border-ink-700/60 bg-ink-900/40 p-3"><dt className="text-[10px] uppercase tracking-wider text-ink-500">E-mail</dt><dd className="mt-1 break-all font-medium text-ink-100">{me?.user.email}</dd></div>
                <div className="rounded-xl border border-ink-700/60 bg-ink-900/40 p-3"><dt className="text-[10px] uppercase tracking-wider text-ink-500">Perfil</dt><dd className="mt-1 font-medium text-ink-100">{me?.user.is_platform_admin ? 'Administrador principal' : me?.active_org.role_label}</dd></div>
                <div className="rounded-xl border border-ink-700/60 bg-ink-900/40 p-3"><dt className="text-[10px] uppercase tracking-wider text-ink-500">Empresa ativa</dt><dd className="mt-1 font-medium text-ink-100">{me?.active_org.name}</dd></div>
              </dl>
            </div>
          </div>
          <div className="space-y-4">
            <div className="surface p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><ShieldCheck size={16} className="text-brand-400" /> Proteções ativas nesta instalação</h3>
              <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-ink-300">
                <li><b className="text-ink-100">Senhas:</b> hash bcrypt com custo 12. Nunca são armazenadas nem devolvidas em texto puro.</li>
                <li><b className="text-ink-100">Sessões:</b> token aleatório em cookie HttpOnly, SameSite=Lax e Secure em produção; no banco fica só o HMAC do token, com validade de 7 dias.</li>
                <li><b className="text-ink-100">Login:</b> bloqueio temporário após 5 tentativas erradas por usuário/IP.</li>
                <li><b className="text-ink-100">Requisições:</b> validação de origem (CSRF), cabeçalhos de segurança e limite de tamanho.</li>
                <li><b className="text-ink-100">Permissões:</b> verificadas no servidor em cada rota. Esconder um botão não é controle de acesso.</li>
                <li><b className="text-ink-100">Multiempresa:</b> todas as consultas são filtradas pela empresa ativa; arquivos e mídias também.</li>
                <li><b className="text-ink-100">Credenciais externas:</b> chaves da NVIDIA e tokens do WhatsApp são cifrados com AES-256-GCM e nunca retornam pela API.</li>
                <li><b className="text-ink-100">Webhooks:</b> a API oficial valida a assinatura X-Hub-Signature-256 com o App Secret.</li>
                <li><b className="text-ink-100">Auditoria:</b> logins, mudanças de configuração, operadores, conversas e integrações ficam registrados.</li>
              </ul>
            </div>
            <div className="surface p-4 sm:p-5">
              <h3 className="font-display text-sm font-semibold text-ink-100">Recuperação de senha</h3>
              <p className="mt-2 text-xs leading-relaxed text-ink-400">{data.smtp_configured ? 'O SMTP está configurado. O link de recuperação é enviado por e-mail e vale por 60 minutos.' : 'O SMTP não está configurado neste servidor. Em produção, a recuperação por e-mail fica indisponível; administradores podem gerar uma senha temporária em Operadores → Redefinir senha. Em desenvolvimento, o link aparece na própria tela.'}</p>
            </div>
          </div>
        </div>
      )}

      {tab === 'integrations' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="surface p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><Bot size={16} className="text-brand-400" /> NVIDIA</h3><Badge className={data.ai?.has_key ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-amber-500/20 bg-amber-500/10 text-amber-300'}>{data.ai?.has_key ? 'Configurada' : 'Sem chave'}</Badge></div>
              <dl className="mt-3 space-y-2 text-xs"><div className="flex justify-between gap-2"><dt className="text-ink-400">Agente</dt><dd className="truncate font-medium text-ink-100">{data.ai?.name || '—'}</dd></div><div className="flex justify-between gap-2"><dt className="text-ink-400">Modelo</dt><dd className="max-w-[170px] truncate font-medium text-ink-100">{data.ai?.model || '—'}</dd></div><div className="flex justify-between gap-2"><dt className="text-ink-400">Atendimento automático</dt><dd className="font-medium text-ink-100">{data.ai?.active && data.ai?.auto_reply_enabled ? 'Ativo' : 'Pausado'}</dd></div><div className="flex justify-between gap-2"><dt className="text-ink-400">Origem da chave</dt><dd className="font-medium text-ink-100">{data.ai?.key_source === 'database' ? 'Banco (criptografada)' : data.ai?.key_source === 'environment' ? 'Variável de ambiente' : '—'}</dd></div></dl>
              {can('ai.manage') ? <Link to="/ia" className="mt-4 inline-flex text-xs font-semibold text-brand-300 hover:text-brand-200">Configurar agente e testar conexão →</Link> : <p className="mt-4 text-[11px] text-ink-500">Você não tem permissão para alterar a IA.</p>}
            </div>
            <div className="surface p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><Wifi size={16} className="text-brand-400" /> WhatsApp</h3><Badge>{data.whatsapp.length} número(s)</Badge></div>
              <div className="mt-3 space-y-2">{data.whatsapp.length === 0 ? <p className="text-xs leading-relaxed text-ink-400">Nenhum número cadastrado. Conecte por QR Code ou API oficial.</p> : data.whatsapp.map((w: any) => { const st = WA_STATUS[w.status] || WA_STATUS.disconnected; return <div key={w.id} className="flex items-center justify-between gap-2 rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2"><div className="min-w-0"><div className="truncate text-xs font-medium text-ink-100">{w.name}</div><div className="text-[10px] text-ink-500">{w.provider === 'cloud' ? 'API oficial' : 'QR Code'} · {w.phone_number || 'sem sessão'}</div></div><Badge className={st.cls}><span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} />{st.label}</Badge></div>; })}</div>
              {can('whatsapp.manage') && <Link to="/whatsapp" className="mt-4 inline-flex text-xs font-semibold text-brand-300 hover:text-brand-200">Gerenciar números →</Link>}
            </div>
            <div className="surface p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><Plug size={16} className="text-brand-400" /> SMTP / e-mail</h3><Badge className={data.smtp_configured ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-amber-500/20 bg-amber-500/10 text-amber-300'}>{data.smtp_configured ? 'Configurado' : 'Não configurado'}</Badge></div>
              <p className="mt-3 text-xs leading-relaxed text-ink-400">Usado para recuperação de senha e envio de convites por e-mail. Configure pelas variáveis de ambiente do servidor: <code className="text-ink-300">SMTP_HOST</code>, <code className="text-ink-300">SMTP_PORT</code>, <code className="text-ink-300">SMTP_USER</code>, <code className="text-ink-300">SMTP_PASS</code> e <code className="text-ink-300">SMTP_FROM</code>.</p>
              <p className="mt-2 text-[11px] leading-relaxed text-ink-500">Por segurança, credenciais de SMTP não são editáveis pela interface nem armazenadas no banco.</p>
            </div>
          </div>
          <div className="surface p-4 sm:p-5">
            <h3 className="font-display text-sm font-semibold text-ink-100">Endereços de integração</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">Endereço público configurado em <code className="text-ink-300">APP_URL</code>. Use na Meta para webhooks da API oficial e no retorno de links de convite/recuperação.</p>
            <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div><span className="label">Aplicação</span><CopyField value={data.app_url} /></div>
              <div><span className="label">Webhook da API oficial (por número)</span><CopyField value={`${data.app_url}/api/webhooks/whatsapp/{instance_id}`} /></div>
            </div>
            <Notice tone="info" className="mt-4">A integração com a NVIDIA é testada de verdade em <b>Inteligência artificial → Testar conexão</b>. A conexão do WhatsApp só fica “Conectada” após a autenticação real do QR Code ou validação das credenciais na Graph API. Nenhuma das duas é simulada.</Notice>
          </div>
        </div>
      )}
    </div>
  );
}
