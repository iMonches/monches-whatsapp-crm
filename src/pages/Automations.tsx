import { useCallback, useEffect, useState } from 'react';
import { Clock, History, Info, Pencil, Plus, RefreshCw, Save, Trash2, Workflow, X, Zap } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../components/toast';
import { Badge, Button, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader, Select, Textarea, Toggle } from '../components/ui';
import { cn, EXEC_STATUS, formatDateTime, formatPhone, relativeTime } from '../lib/format';

interface ActionForm { type: string; params: Record<string, any>; }
interface FormState { name: string; description: string; trigger_type: string; keywords: string; keyword_mode: string; category_id: string; mode: string; is_active: boolean; actions: ActionForm[]; }
const EMPTY: FormState = { name: '', description: '', trigger_type: 'message_received', keywords: '', keyword_mode: 'any', category_id: '', mode: '', is_active: true, actions: [{ type: 'set_category', params: { category_id: '' } }] };

export default function AutomationsPage() {
  const toast = useToast(); const { subscribe } = useRealtime();
  const [data, setData] = useState<any>({ items: [], executions: [], triggers: {}, actions: {}, categories: [], operators: [] });
  const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [modal, setModal] = useState<{ mode: 'new' | 'edit'; id?: string } | null>(null); const [form, setForm] = useState<FormState>(EMPTY); const [formError, setFormError] = useState(''); const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try { const d = await api('/api/automations'); setData(d); setError(''); }
    catch (e) { if (!silent) setError(errorMessage(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => subscribe('automations_update', () => void load(true)), [subscribe, load]);

  const openNew = () => { setForm({ ...EMPTY, actions: [{ type: 'set_category', params: { category_id: data.categories[0]?.id || '' } }] }); setFormError(''); setModal({ mode: 'new' }); };
  const openEdit = (a: any) => {
    const c = a.conditions || {};
    setForm({
      name: a.name, description: a.description || '', trigger_type: a.trigger_type, keywords: (c.keywords || []).join(', '), keyword_mode: c.keyword_mode || 'any',
      category_id: c.category_id || '', mode: c.mode || '', is_active: Boolean(a.is_active),
      actions: (a.actions || []).map((x: any) => ({ type: x.type, params: { ...(x.params || {}) } })),
    });
    setFormError(''); setModal({ mode: 'edit', id: a.id });
  };
  const setAction = (idx: number, type: string) => setForm((f) => { const actions = [...f.actions]; actions[idx] = { type, params: {} }; return { ...f, actions }; });
  const setParam = (idx: number, key: string, value: any) => setForm((f) => { const actions = [...f.actions]; actions[idx] = { ...actions[idx], params: { ...actions[idx].params, [key]: value } }; return { ...f, actions }; });
  const addAction = () => setForm((f) => ({ ...f, actions: [...f.actions, { type: 'mark_important', params: {} }] }));
  const removeAction = (idx: number) => setForm((f) => ({ ...f, actions: f.actions.filter((_, i) => i !== idx) }));

  const save = async () => {
    setFormError('');
    if (form.name.trim().length < 2) { setFormError('Informe um nome para a automação.'); return; }
    const keywords = form.keywords.split(',').map((k) => k.trim()).filter(Boolean);
    if (form.trigger_type === 'keyword' && keywords.length === 0) { setFormError('Informe ao menos uma palavra-chave para este gatilho.'); return; }
    if (form.actions.length === 0) { setFormError('Adicione ao menos uma ação.'); return; }
    for (const [i, a] of form.actions.entries()) {
      if (a.type === 'set_category' && !a.params.category_id) { setFormError(`Ação ${i + 1}: selecione a categoria.`); return; }
      if (a.type === 'assign' && !a.params.user_id) { setFormError(`Ação ${i + 1}: selecione o operador.`); return; }
      if (a.type === 'add_label' && !String(a.params.label || '').trim()) { setFormError(`Ação ${i + 1}: informe a etiqueta.`); return; }
      if (a.type === 'add_tag' && !String(a.params.tag || '').trim()) { setFormError(`Ação ${i + 1}: informe a tag.`); return; }
      if (a.type === 'follow_up') {
        const m = Number(a.params.minutes); if (!Number.isFinite(m) || m < 1 || m > 10080) { setFormError(`Ação ${i + 1}: o tempo deve ficar entre 1 e 10080 minutos.`); return; }
        if (!String(a.params.message || '').trim()) { setFormError(`Ação ${i + 1}: escreva a mensagem de acompanhamento.`); return; }
      }
    }
    const body = {
      name: form.name.trim(), description: form.description.trim(), trigger_type: form.trigger_type, is_active: form.is_active,
      conditions: { keywords, keyword_mode: form.keyword_mode, ...(form.category_id ? { category_id: form.category_id } : {}), ...(form.mode ? { mode: form.mode } : {}) },
      actions: form.actions.map((a) => ({ type: a.type, params: a.params })),
    };
    setSaving(true);
    try {
      if (modal?.mode === 'edit' && modal.id) await api(`/api/automations/${modal.id}`, { method: 'PATCH', json: body });
      else await api('/api/automations', { method: 'POST', json: body });
      toast.success(modal?.mode === 'edit' ? 'Automação atualizada.' : 'Automação criada e ativada.'); setModal(null); await load(true);
    } catch (e) { setFormError(errorMessage(e)); } finally { setSaving(false); }
  };
  const toggle = async (a: any) => {
    setBusy(a.id);
    try { await api(`/api/automations/${a.id}`, { method: 'PATCH', json: { is_active: !a.is_active } }); toast.success(a.is_active ? 'Automação pausada.' : 'Automação ativada.'); await load(true); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };
  const remove = async (a: any) => {
    if (!window.confirm(`Excluir a automação "${a.name}"? Acompanhamentos agendados por ela serão cancelados. O histórico de execuções é preservado.`)) return;
    setBusy(a.id);
    try { await api(`/api/automations/${a.id}`, { method: 'DELETE' }); toast.success('Automação excluída.'); await load(true); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };

  const describeAction = (a: any) => {
    const p = a.params || {}; const label = data.actions[a.type] || a.type;
    if (a.type === 'set_category') return `${label}: ${data.categories.find((c: any) => c.id === p.category_id)?.name || '—'}`;
    if (a.type === 'assign') return `${label}: ${data.operators.find((u: any) => u.id === p.user_id)?.name || '—'}`;
    if (a.type === 'add_label') return `${label}: ${p.label}`;
    if (a.type === 'add_tag') return `${label}: ${p.tag}`;
    if (a.type === 'set_status') return `${label}: ${({ open: 'Em atendimento', waiting: 'Aguardando', closed: 'Finalizada' } as any)[p.status] || p.status}`;
    if (a.type === 'follow_up') return `${label}: ${p.minutes} min após a mensagem — “${String(p.message || '').slice(0, 80)}${String(p.message || '').length > 80 ? '…' : ''}”`;
    if (a.type === 'notify') return `${label}: ${p.message || 'notificação padrão'}`;
    return label;
  };
  const describeTrigger = (a: any) => {
    const c = a.conditions || {}; let base = data.triggers[a.trigger_type] || a.trigger_type;
    if (c.keywords?.length) base += ` (${c.keyword_mode === 'all' ? 'todas' : 'qualquer'}: ${c.keywords.join(', ')})`;
    if (c.category_id) base += ` · categoria ${data.categories.find((x: any) => x.id === c.category_id)?.name || ''}`;
    if (c.mode) base += ` · modo ${c.mode === 'ai' ? 'IA' : 'humano'}`;
    return base;
  };

  if (loading && !data.items.length) return <LoadingState label="Carregando automações..." />;
  if (error && !data.items.length) return <ErrorState message={error} onRetry={() => void load()} />;

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Workflow} title="Automações" subtitle="Crie regras com gatilho, condições e ações. As automações rodam no servidor a cada evento e respeitam o status da conversa, o consentimento e os limites do WhatsApp." actions={<><Button variant="secondary" size="sm" onClick={() => void load(true)}><RefreshCw size={14} /> Atualizar</Button><Button size="sm" onClick={openNew}><Plus size={15} /> Nova automação</Button></>} />

      <Notice tone="info" className="mb-5"><b>Como funciona:</b> “Nova mensagem recebida” e “Palavra-chave” rodam quando o cliente escreve. “Pedido de atendimento humano” roda quando a IA ou um operador transfere para a fila. “Conversa encerrada” roda ao finalizar. O acompanhamento sem resposta só é enviado se o cliente não tiver respondido nem sido atendido até o prazo — e falha com notificação se o WhatsApp estiver desconectado.</Notice>

      {data.items.length === 0 ? (
        <div className="surface mb-5"><EmptyState icon={Workflow} title="Nenhuma automação criada" description="Exemplos: mover para “Orçamentos” quando o cliente pedir orçamento; marcar como importante ao falar “urgente”; enviar acompanhamento após 24h sem resposta." action={<Button size="sm" onClick={openNew}><Plus size={15} /> Nova automação</Button>} /></div>
      ) : (
        <div className="mb-6 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.items.map((a: any) => (
            <div key={a.id} className={cn('surface p-4 sm:p-5', !a.is_active && 'opacity-75')}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-sm font-semibold text-ink-100">{a.name}</h3><Badge className={a.is_active ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : ''}>{a.is_active ? 'Ativa' : 'Pausada'}</Badge></div>{a.description && <p className="mt-1 text-xs leading-relaxed text-ink-400">{a.description}</p>}</div>
                <Toggle checked={Boolean(a.is_active)} onChange={() => void toggle(a)} disabled={busy === a.id} label="Ativar automação" />
              </div>
              <div className="mt-3.5 space-y-2 rounded-xl border border-ink-700/50 bg-ink-900/40 p-3 text-xs">
                <div className="flex gap-2"><span className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-ink-500">Quando</span><span className="text-ink-200">{describeTrigger(a)}</span></div>
                <div className="flex gap-2"><span className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-ink-500">Então</span><div className="space-y-1">{a.actions.map((act: any, i: number) => <div key={i} className="flex items-start gap-1.5 text-ink-200"><Zap size={12} className="mt-0.5 shrink-0 text-brand-400" /><span>{describeAction(act)}</span></div>)}</div></div>
              </div>
              <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-ink-800 pt-3"><span className="text-[11px] text-ink-500">Criada em {formatDateTime(a.created_at)}</span><div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => openEdit(a)}><Pencil size={13} /> Editar</Button><Button size="sm" variant="ghost" className="text-red-300 hover:bg-red-500/10" loading={busy === a.id} onClick={() => void remove(a)}><Trash2 size={13} /> Excluir</Button></div></div>
            </div>
          ))}
        </div>
      )}

      <div className="surface overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-ink-800 px-4 py-3.5"><div><h2 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><History size={15} className="text-brand-400" /> Histórico de execuções</h2><p className="mt-0.5 text-[11px] text-ink-500">Últimas 60 execuções, agendamentos e falhas.</p></div><Button size="sm" variant="secondary" onClick={() => void load(true)}><RefreshCw size={14} /> Atualizar</Button></div>
        {data.executions.length === 0 ? <EmptyState icon={History} title="Nenhuma execução ainda" description="Quando uma automação for disparada por uma conversa real, o resultado aparece aqui." /> : (
          <div className="divide-y divide-ink-800/70">
            {data.executions.map((e: any) => {
              const st = EXEC_STATUS[e.status] || EXEC_STATUS.executed; const d = e.detail || {};
              const info = e.status === 'scheduled' ? `Agendado para ${formatDateTime(e.due_at)} · ${d.minutes} min · “${String(d.message || '').slice(0, 90)}”` : e.status === 'processing' ? 'Processando...' : Array.isArray(d.results) ? d.results.join(' · ') : (d.info || '');
              return (
                <div key={e.id} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                  <div className="w-32 shrink-0 text-[11px] text-ink-500">{relativeTime(e.created_at)}<div className="text-[10px] text-ink-600">{formatDateTime(e.created_at)}</div></div>
                  <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-ink-100">{e.automation_name || 'Automação removida'}</span><Badge className={st.cls}>{st.label}</Badge>{e.contact_name && <span className="text-[11px] text-ink-400">{e.contact_name} · {formatPhone(e.contact_phone)}</span>}</div>{info && <div className="mt-1 break-words text-[11px] leading-relaxed text-ink-400">{info}</div>}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal builder */}
      <Modal open={Boolean(modal)} onClose={() => { if (!saving) setModal(null); }} title={modal?.mode === 'edit' ? 'Editar automação' : 'Nova automação'} description="Defina quando a regra roda, quais condições precisam ser verdadeiras e o que ela faz." size="xl"
        footer={<><Button variant="secondary" onClick={() => setModal(null)} disabled={saving}>Cancelar</Button><Button onClick={() => void save()} loading={saving}><Save size={15} /> {modal?.mode === 'edit' ? 'Salvar alterações' : 'Criar automação'}</Button></>}>
        <div className="space-y-5">
          {formError && <Notice tone="danger">{formError}</Notice>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Nome da automação"><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ex.: Pedido de orçamento vai para Orçamentos" maxLength={120} /></Field>
            <Field label="Gatilho"><Select value={form.trigger_type} onChange={(e) => setForm((f) => ({ ...f, trigger_type: e.target.value }))}>{Object.entries(data.triggers).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</Select></Field>
            <Field label="Descrição (opcional)" className="sm:col-span-2"><Input value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Para que serve esta regra?" maxLength={500} /></Field>
          </div>

          <div className="rounded-2xl border border-ink-700/60 bg-ink-900/30 p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-ink-100"><Info size={14} className="text-sky-400" /> Condições</div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {['keyword', 'message_received', 'human_requested'].includes(form.trigger_type) && (
                <>
                  <Field label={form.trigger_type === 'keyword' ? 'Palavras-chave (obrigatório)' : 'Filtrar por palavras-chave (opcional)'} hint="Separe por vírgula. A comparação ignora maiúsculas e acentos." className="sm:col-span-2"><Input value={form.keywords} onChange={(e) => setForm((f) => ({ ...f, keywords: e.target.value }))} placeholder="orçamento, preço, cotação" /></Field>
                  {form.keywords.trim() && <Field label="Correspondência das palavras"><Select value={form.keyword_mode} onChange={(e) => setForm((f) => ({ ...f, keyword_mode: e.target.value }))}><option value="any">Qualquer uma das palavras</option><option value="all">Todas as palavras</option></Select></Field>}
                </>
              )}
              <Field label="Categoria atual da conversa (opcional)"><Select value={form.category_id} onChange={(e) => setForm((f) => ({ ...f, category_id: e.target.value }))}><option value="">Qualquer categoria</option>{data.categories.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
              <Field label="Modo de atendimento (opcional)"><Select value={form.mode} onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value }))}><option value="">Qualquer modo</option><option value="ai">Com IA</option><option value="human">Com humano</option></Select></Field>
            </div>
            {form.trigger_type === 'conversation_closed' && <p className="mt-3 text-[11px] leading-relaxed text-ink-500">Este gatilho não usa palavras-chave. Use as condições de categoria e modo para limitar quando a regra roda.</p>}
          </div>

          <div className="rounded-2xl border border-ink-700/60 bg-ink-900/30 p-4">
            <div className="mb-3 flex items-center justify-between gap-2"><div className="flex items-center gap-2 text-xs font-semibold text-ink-100"><Zap size={14} className="text-brand-400" /> Ações (executadas nesta ordem)</div><Button type="button" size="sm" variant="secondary" onClick={addAction} disabled={form.actions.length >= 8}><Plus size={13} /> Adicionar ação</Button></div>
            <div className="space-y-3">
              {form.actions.map((a, idx) => (
                <div key={idx} className="rounded-xl border border-ink-700/60 bg-ink-850/70 p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-ink-700 text-[11px] font-semibold text-ink-300">{idx + 1}</span>
                    <Select value={a.type} onChange={(e) => setAction(idx, e.target.value)} className="flex-1 py-2 text-xs">{Object.entries(data.actions).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</Select>
                    <Button type="button" size="icon" variant="ghost" className="shrink-0 text-red-300 hover:bg-red-500/10" disabled={form.actions.length <= 1} onClick={() => removeAction(idx)} title="Remover ação" aria-label="Remover ação"><X size={15} /></Button>
                  </div>
                  <div className="mt-3">
                    {a.type === 'set_category' && <Field label="Mover para a categoria"><Select value={a.params.category_id || ''} onChange={(e) => setParam(idx, 'category_id', e.target.value)}><option value="">Selecione...</option>{data.categories.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
                    {a.type === 'assign' && <Field label="Atribuir ao operador" hint="A conversa passa para atendimento humano com este responsável."><Select value={a.params.user_id || ''} onChange={(e) => setParam(idx, 'user_id', e.target.value)}><option value="">Selecione...</option>{data.operators.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>}
                    {a.type === 'add_label' && <Field label="Etiqueta da conversa"><Input value={a.params.label || ''} onChange={(e) => setParam(idx, 'label', e.target.value)} placeholder="Ex.: orçamento" maxLength={40} /></Field>}
                    {a.type === 'add_tag' && <Field label="Tag no contato (CRM)"><Input value={a.params.tag || ''} onChange={(e) => setParam(idx, 'tag', e.target.value)} placeholder="Ex.: lead-quente" maxLength={40} /></Field>}
                    {a.type === 'set_status' && <Field label="Novo status"><Select value={a.params.status || 'open'} onChange={(e) => setParam(idx, 'status', e.target.value)}><option value="open">Em atendimento</option><option value="waiting">Aguardando</option><option value="closed">Finalizada</option></Select></Field>}
                    {a.type === 'follow_up' && <div className="grid grid-cols-1 gap-3 sm:grid-cols-[150px_minmax(0,1fr)]"><Field label="Após (minutos)" hint="1 a 10080 (7 dias)."><Input type="number" min={1} max={10080} value={a.params.minutes ?? 60} onChange={(e) => setParam(idx, 'minutes', Number(e.target.value))} /></Field><Field label="Mensagem de acompanhamento"><Textarea rows={2} value={a.params.message || ''} onChange={(e) => setParam(idx, 'message', e.target.value)} placeholder="Ex.: Olá! Ainda posso ajudar com sua dúvida?" maxLength={2000} /></Field></div>}
                    {a.type === 'notify' && <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_200px]"><Field label="Mensagem da notificação"><Input value={a.params.message || ''} onChange={(e) => setParam(idx, 'message', e.target.value)} placeholder="Ex.: Cliente pediu orçamento e precisa de retorno." maxLength={500} /></Field><Field label="Enviar para (opcional)"><Select value={a.params.user_id || ''} onChange={(e) => setParam(idx, 'user_id', e.target.value || null)}><option value="">Toda a equipe</option>{data.operators.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field></div>}
                    {['enable_ai', 'handoff', 'mark_important'].includes(a.type) && <p className="text-[11px] leading-relaxed text-ink-400">{a.type === 'enable_ai' ? 'Devolve a conversa para a IA (remove o responsável humano e reabre se estava finalizada).' : a.type === 'handoff' ? 'Move a conversa para a fila de atendimento humano, sem responsável, e notifica a equipe.' : 'Marca a conversa com a estrela de importante.'}</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3.5"><div><div className="text-sm font-medium text-ink-100">Automação ativa</div><div className="mt-0.5 text-[11px] text-ink-400">Pausada, a regra fica salva mas não executa.</div></div><Toggle checked={form.is_active} onChange={(v) => setForm((f) => ({ ...f, is_active: v }))} label="Automação ativa" /></div>
        </div>
      </Modal>
    </div>
  );
}
