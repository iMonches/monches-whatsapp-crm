import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, Banknote, Building2, CheckCircle2, Clock, Columns, GripVertical, History, List, Mail, MessageCircle, Phone,
  Plus, RefreshCw, Search, StickyNote, Target, Trash2, User, Users,
} from 'lucide-react';
import { api, errorMessage, qs } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../components/toast';
import { Avatar, Badge, Button, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader, Select, Tabs, Textarea } from '../components/ui';
import { cn, formatCurrency, formatDate, formatDateTime, formatPhone, relativeTime } from '../lib/format';

/* ------------------------------- Ficha do contato ------------------------------- */
function ContactDetail({ detail, stages, canManage, onClose, onChanged }: { detail: any; stages: any[]; canManage: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast(); const navigate = useNavigate();
  const c = detail.contact;
  const [form, setForm] = useState({ name: '', phone: '', email: '', company: '', cpf: '', process_number: '', tags: '', notes: '', assigned_to: '' });
  const [saving, setSaving] = useState(false); const [note, setNote] = useState(''); const [savingNote, setSavingNote] = useState(false);
  const [opp, setOpp] = useState({ title: '', value: '', stage_id: '', owner_id: '', notes: '' }); const [savingOpp, setSavingOpp] = useState(false); const [oppError, setOppError] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setForm({ name: c.name || '', phone: c.phone || '', email: c.email || '', company: c.company || '', cpf: c.cpf || '', process_number: c.process_number || '', tags: (c.tags || []).join(', '), notes: c.notes || '', assigned_to: c.assigned_to || '' });
    setOpp({ title: `Oportunidade — ${c.name || c.phone}`, value: '', stage_id: stages[0]?.id || '', owner_id: c.assigned_to || '', notes: '' });
    setNote(''); setOppError('');
  }, [c.id, c.updated_at, stages[0]?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (form.name.trim().length < 2) { toast.error('Informe o nome do contato.'); return; }
    setSaving(true);
    try {
      await api(`/api/contacts/${c.id}`, { method: 'PATCH', json: { name: form.name.trim(), phone: form.phone, email: form.email, company: form.company, cpf: form.cpf, process_number: form.process_number, tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean), notes: form.notes, assigned_to: form.assigned_to || null } });
      toast.success('Dados do contato atualizados.'); await onChanged();
    } catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
  };
  const addNote = async () => {
    if (!note.trim()) return; setSavingNote(true);
    try { await api(`/api/contacts/${c.id}/notes`, { method: 'POST', json: { content: note.trim() } }); setNote(''); toast.success('Observação adicionada.'); await onChanged(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setSavingNote(false); }
  };
  const createOpp = async () => {
    setOppError('');
    if (!opp.stage_id) { setOppError('Selecione uma etapa do funil.'); return; }
    setSavingOpp(true);
    try {
      await api('/api/opportunities', { method: 'POST', json: { contact_id: c.id, title: opp.title.trim(), value: Number(opp.value.replace(',', '.')) || 0, stage_id: opp.stage_id, owner_id: opp.owner_id || null, notes: opp.notes.trim() } });
      toast.success('Oportunidade adicionada ao Kanban.'); setOpp({ title: `Oportunidade — ${c.name || c.phone}`, value: '', stage_id: stages[0]?.id || '', owner_id: c.assigned_to || '', notes: '' }); await onChanged();
    } catch (e) { setOppError(errorMessage(e)); } finally { setSavingOpp(false); }
  };
  const remove = async () => {
    if (!window.confirm(`Excluir o contato "${c.name || c.phone}"? Só é possível excluir contatos sem histórico de conversas.`)) return;
    setDeleting(true);
    try { await api(`/api/contacts/${c.id}`, { method: 'DELETE' }); toast.success('Contato excluído.'); onClose(); await onChanged(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setDeleting(false); }
  };
  const openConversation = (id: string) => { onClose(); navigate(`/conversations?id=${id}`); };

  return (
    <Modal open onClose={onClose} title={<span className="flex items-center gap-2.5"><Avatar name={c.name || c.phone} src={c.avatar_url} size="sm" />{c.name || c.phone}</span>} description={`${formatPhone(c.phone)} · Cliente desde ${formatDate(c.first_contact_at || c.created_at)}`} size="xl"
      footer={<><Button variant="ghost" size="sm" className="mr-auto text-red-300 hover:bg-red-500/10" onClick={() => void remove()} loading={deleting} disabled={!canManage} title={!canManage ? 'Sem permissão para excluir' : undefined}><Trash2 size={14} /> Excluir contato</Button><Button variant="secondary" onClick={onClose}>Fechar</Button>{canManage && <Button onClick={() => void save()} loading={saving}>Salvar alterações</Button>}</>}>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><User size={15} className="text-brand-400" /> Dados do cliente</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Nome"><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} disabled={!canManage} /></Field>
            <Field label="Telefone (DDI + DDD + número)"><Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} disabled={!canManage} /></Field>
            <Field label="E-mail"><Input value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} disabled={!canManage} placeholder="cliente@empresa.com" /></Field>
            <Field label="Empresa"><Input value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} disabled={!canManage} /></Field>
            <Field label="CPF"><Input value={form.cpf} onChange={(e) => setForm((f) => ({ ...f, cpf: e.target.value }))} disabled={!canManage} placeholder="000.000.000-00" /></Field>
            <Field label="Nº do processo"><Input value={form.process_number} onChange={(e) => setForm((f) => ({ ...f, process_number: e.target.value }))} disabled={!canManage} /></Field>
            <Field label="Etiquetas" hint="Separe por vírgula." className="sm:col-span-2"><Input value={form.tags} onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))} disabled={!canManage} placeholder="vip, interessado, pós-venda" /></Field>
            <Field label="Responsável" className="sm:col-span-2"><Select value={form.assigned_to} onChange={(e) => setForm((f) => ({ ...f, assigned_to: e.target.value }))} disabled={!canManage}><option value="">Sem responsável</option>{detail.operators.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
            <Field label="Observações do cadastro" className="sm:col-span-2"><Textarea rows={3} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} disabled={!canManage} /></Field>
          </div>
          {c.tags?.length > 0 && <div className="flex flex-wrap gap-1.5">{c.tags.map((t: string) => <Badge key={t} className="border border-brand-500/20 bg-brand-500/10 text-brand-200">{t}</Badge>)}</div>}

          <div className="border-t border-ink-800 pt-4">
            <h3 className="mb-2.5 flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><MessageCircle size={15} className="text-brand-400" /> Histórico de conversas <span className="text-[11px] font-normal text-ink-500">({detail.conversations.length})</span></h3>
            {detail.conversations.length === 0 ? <div className="text-xs text-ink-500">Nenhuma conversa registrada.</div> : (
              <div className="space-y-2">{detail.conversations.map((cv: any) => (
                <button key={cv.id} onClick={() => openConversation(cv.id)} className="flex w-full items-center gap-3 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3 text-left transition hover:border-brand-500/30">
                  <div className="min-w-0 flex-1"><div className="flex items-center gap-2 text-xs font-medium text-ink-100">{cv.status === 'closed' ? 'Finalizada' : cv.status === 'waiting' ? 'Aguardando' : 'Em atendimento'}<span className="text-ink-500">· {cv.mode === 'ai' ? 'IA' : 'Humano'}</span></div><div className="mt-1 line-clamp-1 text-[11px] text-ink-400">{cv.last_message_preview || 'Sem mensagens'}</div><div className="mt-1 text-[10px] text-ink-500">{formatDateTime(cv.last_message_at || cv.created_at)}{cv.instance_name ? ` · ${cv.instance_name}` : ''}</div></div>
                  <ArrowUpRight size={15} className="shrink-0 text-ink-400" />
                </button>
              ))}</div>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <h3 className="mb-2.5 flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><Target size={15} className="text-brand-400" /> Oportunidades <span className="text-[11px] font-normal text-ink-500">({detail.opportunities.length})</span></h3>
            {detail.opportunities.length === 0 ? <div className="text-xs text-ink-500">Nenhuma oportunidade cadastrada.</div> : (
              <div className="space-y-2">{detail.opportunities.map((o: any) => (
                <div key={o.id} className="flex items-center justify-between gap-2 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3">
                  <div className="min-w-0"><div className="truncate text-xs font-medium text-ink-100">{o.title}</div><div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-400"><Badge className={o.status === 'won' ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : o.status === 'lost' ? 'border border-red-500/20 bg-red-500/10 text-red-300' : ''}>{o.stage_name}</Badge><span>{o.owner_name || 'Sem responsável'}</span></div></div>
                  <div className="shrink-0 text-right"><div className="text-xs font-semibold text-brand-300">{formatCurrency(o.value)}</div><div className="mt-0.5 text-[10px] text-ink-500">{relativeTime(o.updated_at)}</div></div>
                </div>
              ))}</div>
            )}
            {canManage && stages.length > 0 && (
              <div className="mt-3 rounded-2xl border border-ink-700/60 bg-ink-900/30 p-3.5">
                <div className="mb-3 text-xs font-semibold text-ink-200">Adicionar oportunidade ao Kanban</div>
                {oppError && <Notice tone="danger" className="mb-2">{oppError}</Notice>}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <Field label="Título" className="sm:col-span-2"><Input value={opp.title} onChange={(e) => setOpp((o) => ({ ...o, title: e.target.value }))} maxLength={160} /></Field>
                  <Field label="Valor potencial (R$)"><Input type="number" min={0} step="0.01" value={opp.value} onChange={(e) => setOpp((o) => ({ ...o, value: e.target.value }))} placeholder="0,00" /></Field>
                  <Field label="Etapa"><Select value={opp.stage_id} onChange={(e) => setOpp((o) => ({ ...o, stage_id: e.target.value }))}>{stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
                  <Field label="Responsável"><Select value={opp.owner_id} onChange={(e) => setOpp((o) => ({ ...o, owner_id: e.target.value }))}><option value="">Sem responsável</option>{detail.operators.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
                  <div className="flex items-end"><Button type="button" variant="secondary" className="w-full" onClick={() => void createOpp()} loading={savingOpp}><Plus size={15} /> Adicionar</Button></div>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-ink-800 pt-4">
            <h3 className="mb-2.5 flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><StickyNote size={15} className="text-amber-400" /> Observações internas</h3>
            {canManage && <div className="mb-3 space-y-2"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anotação visível só para a equipe." maxLength={3000} /><Button size="sm" variant="secondary" onClick={() => void addNote()} loading={savingNote} disabled={!note.trim()}>Adicionar observação</Button></div>}
            <div className="space-y-2">
              {detail.notes.length === 0 && <div className="text-xs text-ink-500">Nenhuma observação interna.</div>}
              {detail.notes.map((n: any) => <div key={n.id} className="rounded-xl border border-amber-500/15 bg-amber-500/[.045] p-3"><div className="whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-200">{n.content}</div><div className="mt-1.5 text-[10px] text-ink-500">{n.author_name || 'Sistema'} · {formatDateTime(n.created_at)}</div></div>)}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------- Página ------------------------------- */
export default function ContactsPage() {
  const { can } = useAuth(); const toast = useToast(); const { subscribe } = useRealtime(); const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'kanban' ? 'kanban' : 'list';
  const selectedContactId = params.get('contact');
  const canManage = can('contacts.manage');

  const [contacts, setContacts] = useState<any[]>([]); const [total, setTotal] = useState(0); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [q, setQ] = useState(''); const [debouncedQ, setDebouncedQ] = useState('');
  const [pipeline, setPipeline] = useState<any>({ pipeline: null, stages: [], opportunities: [], operators: [] }); const [pipeLoading, setPipeLoading] = useState(true); const [pipeError, setPipeError] = useState('');
  const [detail, setDetail] = useState<any>(null); const [detailLoading, setDetailLoading] = useState(false); const [detailError, setDetailError] = useState('');
  const [newOpen, setNewOpen] = useState(false); const [newForm, setNewForm] = useState({ name: '', phone: '', email: '', company: '', tags: '', assigned_to: '', notes: '' }); const [newSaving, setNewSaving] = useState(false); const [newError, setNewError] = useState('');
  const [oppOpen, setOppOpen] = useState(false); const [oppForm, setOppForm] = useState({ contact_id: '', title: '', value: '', stage_id: '', owner_id: '', notes: '' }); const [oppSaving, setOppSaving] = useState(false); const [oppError, setOppError] = useState('');
  const [dragging, setDragging] = useState<string | null>(null); const [dragOver, setDragOver] = useState<string | null>(null);
  const listTimer = useRef<any>(null); const pipeTimer = useRef<any>(null);

  const loadContacts = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try { const d = await api<{ items: any[]; total: number }>(`/api/contacts${qs({ q: debouncedQ })}`); setContacts(d.items); setTotal(d.total); setError(''); }
    catch (e) { if (!silent) setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, [debouncedQ]);
  const loadPipeline = useCallback(async (silent = false) => {
    if (!silent) setPipeLoading(true);
    try { const d = await api('/api/pipeline'); setPipeline(d); setPipeError(''); }
    catch (e) { if (!silent) setPipeError(errorMessage(e)); }
    finally { setPipeLoading(false); }
  }, []);
  useEffect(() => { const t = setTimeout(() => setDebouncedQ(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { void loadContacts(); }, [loadContacts]);
  useEffect(() => { void loadPipeline(); }, [loadPipeline]);

  useEffect(() => {
    const scheduleList = () => { clearTimeout(listTimer.current); listTimer.current = setTimeout(() => void loadContacts(true), 280); };
    const schedulePipe = () => { clearTimeout(pipeTimer.current); pipeTimer.current = setTimeout(() => void loadPipeline(true), 280); };
    const offs = [subscribe('contact_update', scheduleList), subscribe('pipeline_update', () => { schedulePipe(); scheduleList(); }), subscribe('ready', () => { void loadContacts(true); void loadPipeline(true); })];
    return () => { offs.forEach((o) => o()); clearTimeout(listTimer.current); clearTimeout(pipeTimer.current); };
  }, [subscribe, loadContacts, loadPipeline]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true); setDetailError('');
    try { setDetail(await api(`/api/contacts/${id}`)); }
    catch (e) { setDetail(null); setDetailError(errorMessage(e)); }
    finally { setDetailLoading(false); }
  }, []);
  useEffect(() => { if (selectedContactId) void loadDetail(selectedContactId); else setDetail(null); }, [selectedContactId, loadDetail]);

  const setView = (v: string) => { const next = new URLSearchParams(params); if (v === 'kanban') next.set('view', 'kanban'); else next.delete('view'); setParams(next, { replace: true }); };
  const openContact = (id: string) => { const next = new URLSearchParams(params); next.set('contact', id); setParams(next); };
  const closeContact = () => { const next = new URLSearchParams(params); next.delete('contact'); setParams(next, { replace: true }); };
  const refreshDetail = async () => { if (selectedContactId) await loadDetail(selectedContactId); };

  const createContact = async () => {
    setNewError('');
    if (newForm.name.trim().length < 2) { setNewError('Informe o nome do contato.'); return; }
    if (newForm.phone.replace(/\D/g, '').length < 8) { setNewError('Informe um telefone com DDI e DDD.'); return; }
    setNewSaving(true);
    try {
      const d = await api<{ contact: any }>('/api/contacts', { method: 'POST', json: { name: newForm.name.trim(), phone: newForm.phone, email: newForm.email, company: newForm.company, tags: newForm.tags.split(',').map((t) => t.trim()).filter(Boolean), assigned_to: newForm.assigned_to || null, notes: newForm.notes } });
      toast.success('Contato criado e adicionado ao Kanban como novo contato.'); setNewOpen(false); setNewForm({ name: '', phone: '', email: '', company: '', tags: '', assigned_to: '', notes: '' });
      await loadContacts(true); await loadPipeline(true);
      const next = new URLSearchParams(params); next.set('contact', d.contact.id); setParams(next);
    } catch (e) { setNewError(errorMessage(e)); } finally { setNewSaving(false); }
  };

  const createOpp = async () => {
    setOppError('');
    if (!oppForm.contact_id) { setOppError('Selecione um contato.'); return; }
    if (!oppForm.stage_id) { setOppError('Selecione uma etapa.'); return; }
    setOppSaving(true);
    try {
      await api('/api/opportunities', { method: 'POST', json: { contact_id: oppForm.contact_id, title: oppForm.title.trim(), value: Number(oppForm.value.replace(',', '.')) || 0, stage_id: oppForm.stage_id, owner_id: oppForm.owner_id || null, notes: oppForm.notes.trim() } });
      toast.success('Oportunidade criada.'); setOppOpen(false); await loadPipeline(true);
    } catch (e) { setOppError(errorMessage(e)); } finally { setOppSaving(false); }
  };

  const moveOpp = async (oppId: string, stageId: string) => {
    const opp = pipeline.opportunities.find((o: any) => o.id === oppId);
    if (!opp || opp.stage_id === stageId) return;
    setPipeline((p: any) => ({ ...p, opportunities: p.opportunities.map((o: any) => o.id === oppId ? { ...o, stage_id: stageId } : o) }));
    try {
      await api(`/api/opportunities/${oppId}`, { method: 'PATCH', json: { stage_id: stageId } });
      const stage = pipeline.stages.find((s: any) => s.id === stageId);
      toast.success(`Oportunidade movida para “${stage?.name || 'nova etapa'}”.`);
      await loadPipeline(true);
    } catch (e) { toast.error(errorMessage(e)); await loadPipeline(true); }
  };

  const oppsByStage = useMemo(() => { const map: Record<string, any[]> = {}; for (const s of pipeline.stages) map[s.id] = []; for (const o of pipeline.opportunities) { if (!map[o.stage_id]) map[o.stage_id] = []; map[o.stage_id].push(o); } return map; }, [pipeline]);

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Users} title="Contatos e CRM" subtitle="Contatos são criados automaticamente quando um cliente fala com a empresa. Edite a ficha, registre observações e acompanhe oportunidades no Kanban." actions={<>
        <Button variant="secondary" size="sm" onClick={() => { if (view === 'kanban') { void loadPipeline(true); void loadContacts(true); } else void loadContacts(true); }}><RefreshCw size={14} /> Atualizar</Button>
        {canManage && <Button variant="secondary" size="sm" onClick={() => { setNewError(''); setNewOpen(true); }}><Plus size={15} /> Novo contato</Button>}
        {canManage && <Button size="sm" onClick={() => { setOppError(''); setOppForm({ contact_id: '', title: '', value: '', stage_id: pipeline.stages[0]?.id || '', owner_id: '', notes: '' }); setOppOpen(true); }}><Target size={15} /> Nova oportunidade</Button>}
      </>} />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs items={[{ key: 'list', label: 'Lista de contatos', icon: List, count: total }, { key: 'kanban', label: 'Kanban comercial', icon: Columns, count: pipeline.opportunities.length }]} value={view} onChange={setView} className="w-fit max-w-full" />
        {view === 'list' && <div className="relative w-full sm:w-72"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nome, telefone, e-mail, empresa..." className="field py-2 pl-9 text-xs" /></div>}
      </div>

      {view === 'list' ? (
        <div className="surface overflow-hidden">
          {loading && contacts.length === 0 ? <LoadingState label="Carregando contatos..." /> : error && contacts.length === 0 ? <ErrorState message={error} onRetry={() => void loadContacts()} /> : contacts.length === 0 ? (
            <EmptyState icon={Users} title={debouncedQ ? 'Nenhum contato encontrado' : 'Nenhum contato ainda'} description={debouncedQ ? 'Tente buscar por outro nome, telefone ou empresa.' : 'Os contatos aparecem aqui automaticamente quando clientes enviam mensagens pelo WhatsApp. Você também pode cadastrar manualmente.'} action={!debouncedQ && canManage ? <Button size="sm" onClick={() => setNewOpen(true)}><Plus size={15} /> Novo contato</Button> : undefined} />
          ) : (
            <>
              {/* Tabela desktop */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-ink-800 bg-ink-900/50 text-[10px] uppercase tracking-wider text-ink-500"><tr><th className="px-4 py-3 font-semibold">Cliente</th><th className="px-4 py-3 font-semibold">Contato</th><th className="px-4 py-3 font-semibold">Etiquetas</th><th className="px-4 py-3 font-semibold">Conversas</th><th className="px-4 py-3 font-semibold">Comercial</th><th className="px-4 py-3 font-semibold">Último contato</th><th className="px-2 py-3" /></tr></thead>
                  <tbody className="divide-y divide-ink-800/70">
                    {contacts.map((c) => (
                      <tr key={c.id} onClick={() => openContact(c.id)} className="table-row-hover cursor-pointer">
                        <td className="px-4 py-3"><div className="flex items-center gap-3"><Avatar name={c.name || c.phone} src={c.avatar_url} size="sm" /><div className="min-w-0"><div className="truncate font-semibold text-ink-100">{c.name || c.phone}</div><div className="mt-0.5 truncate text-[11px] text-ink-500">{c.company || (c.owner_name ? `Responsável: ${c.owner_name}` : 'Sem responsável')}</div></div></div></td>
                        <td className="px-4 py-3"><div className="text-ink-200">{formatPhone(c.phone)}</div><div className="mt-0.5 truncate text-[11px] text-ink-500">{c.email || '—'}</div></td>
                        <td className="px-4 py-3"><div className="flex max-w-[190px] flex-wrap gap-1">{(c.tags || []).slice(0, 3).map((t: string) => <Badge key={t} className="bg-ink-800 text-[10px] text-ink-300">{t}</Badge>)}{(c.tags || []).length === 0 && <span className="text-ink-600">—</span>}</div></td>
                        <td className="px-4 py-3"><span className="inline-flex items-center gap-1.5 text-ink-200"><MessageCircle size={13} className="text-ink-500" />{c.conversation_count}</span></td>
                        <td className="px-4 py-3">{c.opportunity_status === 'won' ? <Badge className="border border-brand-500/20 bg-brand-500/10 text-brand-300">Ganho</Badge> : c.opportunity_status === 'lost' ? <Badge className="border border-red-500/20 bg-red-500/10 text-red-300">Perdido</Badge> : c.opportunity_status === 'open' ? <Badge className="border border-sky-500/20 bg-sky-500/10 text-sky-300">Em aberto</Badge> : <span className="text-ink-600">—</span>}</td>
                        <td className="px-4 py-3 text-ink-400"><span title={formatDateTime(c.last_contact_at)}>{c.last_contact_at ? relativeTime(c.last_contact_at) : '—'}</span></td>
                        <td className="px-2 py-3 text-right"><ArrowUpRight size={15} className="text-ink-500" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* Cards mobile */}
              <div className="divide-y divide-ink-800/70 md:hidden">
                {contacts.map((c) => (
                  <button key={c.id} onClick={() => openContact(c.id)} className="flex w-full items-start gap-3 p-3.5 text-left transition hover:bg-ink-800/40">
                    <Avatar name={c.name || c.phone} src={c.avatar_url} size="sm" />
                    <div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold text-ink-100">{c.name || c.phone}</span><span className="shrink-0 text-[10px] text-ink-500">{c.last_contact_at ? relativeTime(c.last_contact_at) : ''}</span></div><div className="mt-0.5 text-xs text-ink-400">{formatPhone(c.phone)}</div><div className="mt-1.5 flex flex-wrap items-center gap-1.5"><Badge className="bg-ink-800 text-[10px] text-ink-300"><MessageCircle size={10} /> {c.conversation_count} conversa(s)</Badge>{c.opportunity_status === 'open' && <Badge className="border border-sky-500/20 bg-sky-500/10 text-[10px] text-sky-300">Em aberto</Badge>}{c.opportunity_status === 'won' && <Badge className="border border-brand-500/20 bg-brand-500/10 text-[10px] text-brand-300">Ganho</Badge>}{(c.tags || []).slice(0, 2).map((t: string) => <Badge key={t} className="bg-ink-800 text-[10px] text-ink-300">{t}</Badge>)}</div></div>
                  </button>
                ))}
              </div>
              <div className="border-t border-ink-800 px-4 py-2.5 text-[11px] text-ink-500">Mostrando {contacts.length} de {total} contato(s){debouncedQ ? ` para “${debouncedQ}”` : ''}.</div>
            </>
          )}
        </div>
      ) : (
        <div>
          {pipeLoading && !pipeline.pipeline ? <LoadingState label="Carregando funil comercial..." /> : pipeError && !pipeline.pipeline ? <ErrorState message={pipeError} onRetry={() => void loadPipeline()} /> : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-500"><span>Arraste os cartões entre as colunas ou use o seletor de etapa no cartão (útil no celular). O status comercial é atualizado conforme a etapa.</span><span>{pipeline.opportunities.length} oportunidade(s) · {formatCurrency(pipeline.opportunities.filter((o: any) => o.status === 'open').reduce((s: number, o: any) => s + (o.value || 0), 0))} em aberto</span></div>
              <div className="scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4 pb-3 md:mx-0 md:px-0">
                {pipeline.stages.map((stage: any) => {
                  const list = oppsByStage[stage.id] || []; const totalValue = list.reduce((s, o) => s + (o.value || 0), 0);
                  return (
                    <div key={stage.id} onDragOver={(e) => { e.preventDefault(); setDragOver(stage.id); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver((s) => s === stage.id ? null : s); }} onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain') || dragging; setDragOver(null); setDragging(null); if (id) void moveOpp(id, stage.id); }}
                      className={cn('flex w-[282px] shrink-0 flex-col rounded-2xl border bg-ink-900/50 transition sm:w-[292px]', dragOver === stage.id ? 'border-brand-500/50 bg-brand-500/[.04]' : 'border-ink-700/60')}>
                      <div className="border-b border-ink-800/80 p-3.5">
                        <div className="flex items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: stage.color || '#34d380' }} /><h3 className="truncate font-display text-sm font-semibold text-ink-100">{stage.name}</h3><span className="rounded-full bg-ink-700/70 px-1.5 py-0.5 text-[10px] text-ink-300">{list.length}</span></div></div>
                        <div className="mt-1.5 text-[11px] text-ink-500">{formatCurrency(totalValue)} em valor potencial</div>
                      </div>
                      <div className="flex min-h-[160px] max-h-[calc(100dvh-310px)] flex-1 flex-col gap-2 overflow-y-auto p-2.5">
                        {list.length === 0 ? <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-ink-700/70 px-3 py-8 text-center text-[11px] text-ink-600">{dragOver === stage.id ? 'Solte aqui para mover' : 'Nenhuma oportunidade nesta etapa'}</div> : list.map((o: any) => (
                          <div key={o.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', o.id); e.dataTransfer.effectAllowed = 'move'; setDragging(o.id); }} onDragEnd={() => { setDragging(null); setDragOver(null); }}
                            onClick={() => openContact(o.contact_id)} className={cn('cursor-grab rounded-xl border border-ink-700/70 bg-ink-800/80 p-3 shadow-sm transition hover:border-brand-500/30 active:cursor-grabbing', dragging === o.id && 'opacity-50')}>
                            <div className="flex items-start gap-2">
                              <GripVertical size={14} className="mt-0.5 hidden shrink-0 text-ink-600 sm:block" />
                              <Avatar name={o.contact_name || o.contact_phone} src={o.avatar_url} size="xs" />
                              <div className="min-w-0 flex-1"><div className="truncate text-xs font-semibold text-ink-100">{o.contact_name || o.contact_phone}</div><div className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-400"><Phone size={10} />{formatPhone(o.contact_phone)}</div></div>
                              <span className={cn('h-2 w-2 shrink-0 rounded-full', o.status === 'won' ? 'bg-brand-400' : o.status === 'lost' ? 'bg-red-400' : 'bg-sky-400')} title={o.status === 'won' ? 'Ganho' : o.status === 'lost' ? 'Perdido' : 'Em aberto'} />
                            </div>
                            {o.title && <div className="mt-2 line-clamp-2 text-[11px] leading-snug text-ink-300">{o.title}</div>}
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <Badge className="border border-brand-500/20 bg-brand-500/10 px-2 py-0.5 text-[10px] text-brand-300"><Banknote size={10} /> {formatCurrency(o.value)}</Badge>
                              {o.owner_name ? <Badge className="bg-ink-700/60 px-2 py-0.5 text-[10px] text-ink-300"><User size={10} /> {o.owner_name.split(' ')[0]}</Badge> : <Badge className="bg-ink-700/60 px-2 py-0.5 text-[10px] text-ink-500">Sem responsável</Badge>}
                            </div>
                            <div className="mt-2 flex items-center justify-between gap-2 border-t border-ink-700/60 pt-2 text-[10px] text-ink-500"><span title={formatDateTime(o.last_message_at || o.updated_at)}><Clock size={10} className="mr-1 inline" />{o.last_message_at ? `Última interação ${relativeTime(o.last_message_at)}` : `Atualizada ${relativeTime(o.updated_at)}`}</span></div>
                            <div className="mt-2 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <Select value={o.stage_id} onChange={(e) => void moveOpp(o.id, e.target.value)} aria-label="Mover oportunidade de etapa" className="flex-1 pl-2 pr-7 py-1.5 text-[10px]" style={{ backgroundPosition: 'right 6px center' }}>
                                {pipeline.stages.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                              </Select>
                              {o.last_conversation_id && <Link to={`/conversations?id=${o.last_conversation_id}`} title="Abrir conversa" className="rounded-lg border border-ink-600 p-1.5 text-ink-300 transition hover:border-brand-500/40 hover:text-brand-300"><MessageCircle size={13} /></Link>}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Modal novo contato */}
      <Modal open={newOpen} onClose={() => { if (!newSaving) setNewOpen(false); }} title="Novo contato" description="Cadastre um cliente manualmente. Ele também entra no Kanban como novo contato." size="lg"
        footer={<><Button variant="secondary" onClick={() => setNewOpen(false)} disabled={newSaving}>Cancelar</Button><Button onClick={() => void createContact()} loading={newSaving}>Criar contato</Button></>}>
        <div className="space-y-4">
          {newError && <Notice tone="danger">{newError}</Notice>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Nome completo"><Input value={newForm.name} onChange={(e) => setNewForm((f) => ({ ...f, name: e.target.value }))} placeholder="Nome do cliente" maxLength={120} /></Field>
            <Field label="Telefone" hint="Com DDI e DDD. Ex.: 5511999998888."><Input value={newForm.phone} onChange={(e) => setNewForm((f) => ({ ...f, phone: e.target.value }))} placeholder="5511999998888" /></Field>
            <Field label="E-mail (opcional)"><Input type="email" value={newForm.email} onChange={(e) => setNewForm((f) => ({ ...f, email: e.target.value }))} placeholder="cliente@empresa.com" /></Field>
            <Field label="Empresa (opcional)"><Input value={newForm.company} onChange={(e) => setNewForm((f) => ({ ...f, company: e.target.value }))} /></Field>
            <Field label="Etiquetas (opcional)" hint="Separe por vírgula."><Input value={newForm.tags} onChange={(e) => setNewForm((f) => ({ ...f, tags: e.target.value }))} placeholder="vip, orçamento" /></Field>
            <Field label="Responsável (opcional)"><Select value={newForm.assigned_to} onChange={(e) => setNewForm((f) => ({ ...f, assigned_to: e.target.value }))}><option value="">Sem responsável</option>{pipeline.operators.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
            <Field label="Observações (opcional)" className="sm:col-span-2"><Textarea rows={3} value={newForm.notes} onChange={(e) => setNewForm((f) => ({ ...f, notes: e.target.value }))} /></Field>
          </div>
        </div>
      </Modal>

      {/* Modal nova oportunidade */}
      <Modal open={oppOpen} onClose={() => { if (!oppSaving) setOppOpen(false); }} title="Nova oportunidade" description="Adicione um negócio ao funil comercial. Você poderá arrastá-lo entre as etapas no Kanban." size="lg"
        footer={<><Button variant="secondary" onClick={() => setOppOpen(false)} disabled={oppSaving}>Cancelar</Button><Button onClick={() => void createOpp()} loading={oppSaving} disabled={!oppForm.contact_id}>Adicionar ao Kanban</Button></>}>
        <div className="space-y-4">
          {oppError && <Notice tone="danger">{oppError}</Notice>}
          <Field label="Contato"><Select value={oppForm.contact_id} onChange={(e) => { const c = contacts.find((x) => x.id === e.target.value); setOppForm((f) => ({ ...f, contact_id: e.target.value, title: f.title || (c ? `Oportunidade — ${c.name || c.phone}` : ''), owner_id: f.owner_id || c?.owner_id || '' })); }}><option value="">Selecione um contato...</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name || c.phone} · {formatPhone(c.phone)}</option>)}</Select>{contacts.length === 0 && <span className="mt-1.5 block text-[11px] text-ink-500">Nenhum contato encontrado. Cadastre um contato primeiro.</span>}</Field>
          <Field label="Título da oportunidade"><Input value={oppForm.title} onChange={(e) => setOppForm((f) => ({ ...f, title: e.target.value }))} placeholder="Ex.: Plano completo — cliente Maria" maxLength={160} /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Valor potencial (R$)"><Input type="number" min={0} step="0.01" value={oppForm.value} onChange={(e) => setOppForm((f) => ({ ...f, value: e.target.value }))} placeholder="0,00" /></Field>
            <Field label="Etapa inicial"><Select value={oppForm.stage_id} onChange={(e) => setOppForm((f) => ({ ...f, stage_id: e.target.value }))}>{pipeline.stages.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="Responsável"><Select value={oppForm.owner_id} onChange={(e) => setOppForm((f) => ({ ...f, owner_id: e.target.value }))}><option value="">Sem responsável</option>{pipeline.operators.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
          </div>
          <Field label="Observações (opcional)"><Textarea rows={2} value={oppForm.notes} onChange={(e) => setOppForm((f) => ({ ...f, notes: e.target.value }))} /></Field>
          {contacts.length >= 300 && <Notice tone="info">A lista mostra até 300 contatos. Use a busca na aba Lista para localizar contatos específicos.</Notice>}
        </div>
      </Modal>

      {/* Ficha do contato */}
      {selectedContactId && (
        detailLoading && !detail ? (
          <Modal open onClose={closeContact} title="Ficha do cliente"><LoadingState label="Carregando ficha..." /></Modal>
        ) : detailError && !detail ? (
          <Modal open onClose={closeContact} title="Ficha do cliente"><ErrorState message={detailError} onRetry={() => void loadDetail(selectedContactId)} /></Modal>
        ) : detail ? (
          <ContactDetail detail={detail} stages={pipeline.stages} canManage={canManage} onClose={closeContact} onChanged={async () => { await refreshDetail(); await loadContacts(true); await loadPipeline(true); }} />
        ) : null
      )}
    </div>
  );
}
