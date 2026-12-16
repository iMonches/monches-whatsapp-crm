import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Bot, BookOpen, CheckCircle2, GraduationCap, Info, Pencil, Plus, Send, ShieldCheck, Sparkles, Trash2, User } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/toast';
import { Badge, Button, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader, Spinner, Textarea } from '../components/ui';
import { cn, formatDateTime } from '../lib/format';

const SUGGESTIONS = [
  'Olá, quanto custa o serviço?',
  'Quero saber o preço do plano completo.',
  'Vocês atendem no sábado?',
  'Quero falar com um atendente humano.',
  'Quais formas de pagamento vocês aceitam?',
];

export default function TrainingPage() {
  const { can } = useAuth(); const toast = useToast();
  const [sessions, setSessions] = useState<any[]>([]); const [sessionsLoading, setSessionsLoading] = useState(true); const [sessionsError, setSessionsError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ session: any; messages: any[] } | null>(null); const [detailLoading, setDetailLoading] = useState(false); const [detailError, setDetailError] = useState('');
  const [creating, setCreating] = useState(false); const [deleting, setDeleting] = useState('');
  const [text, setText] = useState(''); const [sending, setSending] = useState(false); const [chatError, setChatError] = useState('');
  const [counts, setCounts] = useState({ pending: 0, approved: 0, rejected: 0, total: 0 });
  const [teach, setTeach] = useState<{ title: string; category: string; content: string } | null>(null); const [teachSaving, setTeachSaving] = useState(false); const [teachError, setTeachError] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null); const textRef = useRef<HTMLTextAreaElement>(null);

  const loadSessions = useCallback(async (selectId?: string | null) => {
    try {
      const d = await api<{ items: any[] }>('/api/ai/training/sessions');
      setSessions(d.items); setSessionsError('');
      if (selectId !== undefined) setSelectedId(selectId);
      else if (!selectedIdRef.current && d.items.length) setSelectedId(d.items[0].id);
    } catch (e) { setSessionsError(errorMessage(e)); }
    finally { setSessionsLoading(false); }
  }, []);
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);

  const loadCounts = useCallback(async () => { try { const d = await api<{ counts: typeof counts }>('/api/ai/knowledge'); setCounts(d.counts); } catch { /* indicador secundário */ } }, []);
  useEffect(() => { void loadSessions(); void loadCounts(); }, [loadSessions, loadCounts]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true); setDetailError('');
    try { setDetail(await api<{ session: any; messages: any[] }>(`/api/ai/training/sessions/${id}`)); }
    catch (e) { setDetail(null); setDetailError(errorMessage(e)); }
    finally { setDetailLoading(false); }
  }, []);
  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    setChatError(''); setText(''); void loadDetail(selectedId);
  }, [selectedId, loadDetail]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ block: 'end' }); }, [detail?.messages.length]);

  const createSession = async () => {
    setCreating(true); setChatError('');
    try {
      const d = await api<{ session: any }>('/api/ai/training/sessions', { method: 'POST', json: {} });
      toast.success('Nova simulação criada. Ela não altera o atendimento real.');
      selectedIdRef.current = d.session.id;
      await loadSessions(d.session.id); setDetail({ session: d.session, messages: [] });
      setTimeout(() => textRef.current?.focus(), 150);
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setCreating(false); }
  };
  const deleteSession = async (s: any) => {
    if (!window.confirm(`Excluir a simulação "${s.title}" e todo o histórico dela? Conversas reais e conhecimento aprovado não são afetados.`)) return;
    setDeleting(s.id);
    try {
      await api(`/api/ai/training/sessions/${s.id}`, { method: 'DELETE' });
      toast.success('Simulação excluída.');
      const nextId = selectedId === s.id ? null : selectedId;
      selectedIdRef.current = nextId;
      await loadSessions(nextId); if (!nextId) setDetail(null);
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setDeleting(''); }
  };

  const send = async () => {
    const content = text.trim(); if (!content || !selectedId || sending) return;
    setSending(true); setChatError('');
    try {
      const d = await api<{ user_message: any; assistant_message: any; result: any }>(`/api/ai/training/sessions/${selectedId}/messages`, { method: 'POST', json: { content } });
      setText('');
      setDetail((prev) => prev ? { ...prev, messages: [...prev.messages, d.user_message, d.assistant_message] } : prev);
      void loadSessions(selectedId);
    } catch (e) {
      setChatError(errorMessage(e));
      await loadDetail(selectedId).catch(() => undefined);
    } finally { setSending(false); }
  };

  const openTeach = (assistantMsg: any, index: number) => {
    const msgs = detail?.messages || [];
    let question = '';
    for (let i = index - 1; i >= 0; i--) { if (msgs[i].role === 'user') { question = msgs[i].content; break; } }
    const title = (question || 'Conhecimento do treinamento').slice(0, 120);
    setTeach({ title, category: 'Treinamento', content: assistantMsg.content });
    setTeachError('');
  };
  const saveTeach = async () => {
    if (!teach) return;
    if (teach.title.trim().length < 2 || teach.content.trim().length < 2) { setTeachError('Informe a pergunta/título e a resposta correta.'); return; }
    setTeachSaving(true); setTeachError('');
    try {
      await api('/api/ai/knowledge', { method: 'POST', json: { title: teach.title.trim(), category: teach.category.trim() || 'Treinamento', content: teach.content.trim(), approve: false } });
      toast.success('Conhecimento criado como PENDENTE. Ele só será usado pela IA depois da aprovação.');
      setTeach(null); await loadCounts();
    } catch (e) { setTeachError(errorMessage(e)); }
    finally { setTeachSaving(false); }
  };

  return (
    <div className="animate-fade-up">
      <PageHeader icon={GraduationCap} title="Treinamento da IA" subtitle="Converse com a IA como se fosse um cliente, avalie as respostas e transforme os aprendizados em conhecimento aprovado. Nada aqui altera o atendimento real sem revisão." />

      <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <Notice tone="info" className="lg:col-span-2"><b>Ambientes separados:</b> as conversas deste simulador ficam em <b>sessões de treinamento</b> e nunca viram histórico de clientes. A IA usa apenas <b>conhecimento aprovado</b>, instruções ativas e regras fixas. Para mudar o comportamento em produção, cadastre e aprove um conhecimento ou edite as instruções.</Notice>
        <div className="surface-2 flex items-center justify-between gap-3 p-3.5">
          <div><div className="text-[11px] font-medium uppercase tracking-wider text-ink-500">Base de conhecimento</div><div className="mt-1.5 flex flex-wrap gap-1.5"><Badge className="border border-brand-500/20 bg-brand-500/10 text-brand-300">{counts.approved} aprovados</Badge><Badge className={counts.pending ? 'border border-amber-500/20 bg-amber-500/10 text-amber-300' : ''}>{counts.pending} pendentes</Badge></div></div>
          {can('ai.manage') ? <Link to="/ia?tab=knowledge" className="text-xs font-semibold text-brand-300 hover:text-brand-200">Revisar →</Link> : <span className="max-w-[96px] text-[10px] leading-snug text-ink-500">Aprovação feita por um administrador.</span>}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
        {/* Sessões */}
        <div className="surface flex max-h-[70dvh] flex-col overflow-hidden xl:max-h-[calc(100dvh-230px)]">
          <div className="flex items-center justify-between gap-2 border-b border-ink-800 p-3.5">
            <div><div className="text-sm font-semibold text-ink-100">Simulações</div><div className="mt-0.5 text-[11px] text-ink-500">Histórico de treinamento</div></div>
            <Button size="sm" onClick={() => void createSession()} loading={creating}><Plus size={14} /> Nova</Button>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {sessionsLoading ? <div className="flex justify-center py-8"><Spinner /></div> : sessionsError ? <ErrorState message={sessionsError} onRetry={() => void loadSessions()} /> : sessions.length === 0 ? (
              <div className="px-4 py-8 text-center"><Sparkles size={22} className="mx-auto mb-2 text-ink-500" /><div className="text-xs font-medium text-ink-200">Nenhuma simulação ainda</div><p className="mt-1 text-[11px] leading-relaxed text-ink-500">Crie uma simulação e converse como um cliente para avaliar e corrigir a IA.</p></div>
            ) : sessions.map((s) => (
              <div key={s.id} role="button" tabIndex={0} onClick={() => setSelectedId(s.id)} onKeyDown={(e) => { if (e.key === 'Enter') setSelectedId(s.id); }}
                className={cn('group mb-1 flex cursor-pointer items-start gap-2 rounded-xl px-3 py-2.5 transition', selectedId === s.id ? 'bg-brand-500/10 shadow-[inset_0_0_0_1px_rgba(52,211,128,.18)]' : 'hover:bg-ink-800/70')}>
                <div className="min-w-0 flex-1"><div className={cn('truncate text-xs font-medium', selectedId === s.id ? 'text-brand-200' : 'text-ink-200')}>{s.title}</div><div className="mt-1 text-[10px] text-ink-500">{s.message_count} mensagem(ns) · {formatDateTime(s.updated_at)}</div></div>
                <button type="button" onClick={(e) => { e.stopPropagation(); void deleteSession(s); }} disabled={deleting === s.id} aria-label={`Excluir simulação ${s.title}`} className="rounded-lg p-1.5 text-ink-500 opacity-70 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100">{deleting === s.id ? <Spinner className="h-3.5 w-3.5" /> : <Trash2 size={13} />}</button>
              </div>
            ))}
          </div>
        </div>

        {/* Simulador */}
        <div className="surface flex h-[72dvh] flex-col overflow-hidden xl:h-[calc(100dvh-230px)] xl:min-h-[540px]">
          {!selectedId ? (
            <EmptyState icon={GraduationCap} title="Comece uma simulação" description="Crie uma nova simulação e escreva como um cliente escreveria no WhatsApp. A IA responde usando apenas a base aprovada — e você decide o que deve virar conhecimento." action={<Button onClick={() => void createSession()} loading={creating}><Plus size={15} /> Nova simulação</Button>} />
          ) : detailLoading && !detail ? <LoadingState label="Abrindo simulação..." /> : detailError && !detail ? <ErrorState message={detailError} onRetry={() => void loadDetail(selectedId)} /> : detail ? (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-ink-800 px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5"><div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-brand-500/20 bg-brand-500/10 text-brand-300"><Bot size={16} /></div><div className="min-w-0"><div className="truncate text-sm font-semibold text-ink-100">{detail.session.title}</div><div className="text-[11px] text-ink-500">Simulador · não envia mensagens reais</div></div></div>
                <Badge className="border border-ink-600 bg-ink-700/60 text-ink-300"><ShieldCheck size={12} /> Ambiente de teste</Badge>
              </div>
              <div className="chat-bg flex-1 overflow-y-auto p-3 sm:p-4">
                {detail.messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-ink-700 bg-ink-850 text-brand-400"><Bot size={22} /></div>
                    <div className="text-sm font-semibold text-ink-100">Converse como se fosse um cliente</div>
                    <p className="mt-1 max-w-md text-xs leading-relaxed text-ink-400">Pergunte preços, prazos ou situações reais. Depois avalie a resposta: se estiver correta, transforme em conhecimento; se não, corrija antes de enviar para aprovação.</p>
                    <div className="mt-4 flex max-w-lg flex-wrap justify-center gap-1.5">{SUGGESTIONS.map((s) => <button key={s} onClick={() => { setText(s); textRef.current?.focus(); }} className="chip border border-ink-700 bg-ink-850/80 px-3 py-1.5 text-[11px] text-ink-300 transition hover:border-brand-500/30 hover:text-brand-200">{s}</button>)}</div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {detail.messages.map((m, i) => {
                      const mine = m.role === 'user'; const meta = m.meta || {};
                      return (
                        <div key={m.id} className={cn('flex gap-2.5', mine ? 'justify-end' : 'justify-start')}>
                          {!mine && <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-500/20 bg-sky-500/10 text-sky-300"><Bot size={14} /></div>}
                          <div className={cn('max-w-[86%] sm:max-w-[76%]', mine && 'flex flex-col items-end')}>
                            <div className={cn('rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-sm', mine ? 'rounded-br-md border border-brand-500/20 bg-[#0e3a29] text-ink-50' : 'rounded-bl-md border border-ink-700/70 bg-ink-800 text-ink-100')}>
                              <p className="whitespace-pre-wrap break-words">{m.content}</p>
                            </div>
                            <div className={cn('mt-1 flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-ink-500', mine && 'justify-end')}>
                              <span>{mine ? <User size={10} className="mr-0.5 inline" /> : <Sparkles size={10} className="mr-0.5 inline" />}{mine ? 'Você (cliente simulado)' : 'IA'} · {formatDateTime(m.created_at)}</span>
                              {!mine && meta.handoff && <span className="chip border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">Encaminharia para humano</span>}
                              {!mine && meta.intent && <span className="chip bg-ink-800 px-1.5 py-0.5 text-[10px] text-ink-300">Intenção: {meta.intent}</span>}
                            </div>
                            {!mine && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-0.5">
                                <Button size="sm" variant="secondary" onClick={() => openTeach(m, i)}><BookOpen size={13} /> Transformar em conhecimento</Button>
                                {(meta.knowledge_used || []).map((k: any) => <span key={k.id} title="Conhecimento aprovado usado nesta resposta" className="chip border border-brand-500/15 bg-brand-500/[.06] px-2 py-0.5 text-[10px] text-brand-300"><CheckCircle2 size={10} /> {k.title}</span>)}
                                {(!meta.knowledge_used || meta.knowledge_used.length === 0) && <span className="chip border border-ink-700 px-2 py-0.5 text-[10px] text-ink-500">Nenhum conhecimento aprovado usado</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    <div ref={bottomRef} className="h-1" />
                  </div>
                )}
              </div>
              <div className="border-t border-ink-800 bg-ink-900/70 p-3">
                {chatError && <div className="mb-2 flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/[.08] px-3 py-2 text-xs leading-relaxed text-red-200"><AlertCircle size={14} className="mt-0.5 shrink-0" /><span className="flex-1">{chatError}{can('ai.manage') && <Link to="/ia" className="ml-1 font-semibold underline">Abrir configuração da IA</Link>}</span></div>}
                <div className="flex items-end gap-2">
                  <textarea ref={textRef} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} rows={1} maxLength={4000} placeholder="Escreva como um cliente escreveria..." className="field max-h-28 min-h-[44px] flex-1 resize-none py-3 text-sm leading-relaxed" disabled={sending} />
                  <Button size="icon" className="h-11 w-11 shrink-0" onClick={() => void send()} loading={sending} disabled={sending || !text.trim()} title="Enviar mensagem de teste" aria-label="Enviar mensagem de teste"><Send size={18} /></Button>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 px-1 text-[10px] text-ink-500"><span>Enter envia · Shift+Enter quebra linha</span><span className="hidden sm:inline">A resposta depende da conexão real com a NVIDIA.</span></div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <Modal open={Boolean(teach)} onClose={() => { if (!teachSaving) setTeach(null); }} title="Transformar em conhecimento" description="Revise e corrija a resposta antes de enviar. O conteúdo será criado como PENDENTE e só valerá para a IA após aprovação de um administrador." size="lg"
        footer={<><Button variant="secondary" onClick={() => setTeach(null)} disabled={teachSaving}>Cancelar</Button><Button onClick={() => void saveTeach()} loading={teachSaving}><BookOpen size={15} /> Enviar para aprovação</Button></>}>
        {teach && (
          <div className="space-y-4">
            {teachError && <Notice tone="danger">{teachError}</Notice>}
            <Notice tone="info">A simulação não altera a IA automaticamente. Este conhecimento ficará pendente até a aprovação em <b>Inteligência artificial → Base de conhecimento</b>.</Notice>
            <Field label="Pergunta / título"><Input value={teach.title} onChange={(e) => setTeach((t) => t ? { ...t, title: e.target.value } : t)} maxLength={180} /></Field>
            <Field label="Categoria"><Input value={teach.category} onChange={(e) => setTeach((t) => t ? { ...t, category: e.target.value } : t)} placeholder="Ex.: Preços, Treinamento" maxLength={80} /></Field>
            <Field label="Resposta correta" hint="Corrija o que a IA respondeu. Este texto será a fonte oficial sobre o assunto depois de aprovado."><Textarea rows={8} value={teach.content} onChange={(e) => setTeach((t) => t ? { ...t, content: e.target.value } : t)} maxLength={20000} /></Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
