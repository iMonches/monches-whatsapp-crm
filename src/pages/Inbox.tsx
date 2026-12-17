import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, Bot, Check, CheckCheck, CheckCircle2, Clock, CornerUpLeft, Download, FileText, Image as ImageIcon, Inbox as InboxIcon,
  Info, MailOpen, MessageCircle, Paperclip, Plus, RefreshCw, RotateCcw, Search, Send, Share2, Smile, Sparkles, Star, StickyNote, Trash2,
  User, UserCheck, Users, X, Zap,
} from 'lucide-react';
import { api, errorMessage, qs, uploadFile } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../components/toast';
import { Avatar, Badge, Button, EmptyState, ErrorState, LoadingState, Modal, Notice, Select, Spinner, Textarea } from '../components/ui';
import {
  cn, CONV_STATUS, dayLabel, EMOJIS, formatBytes, formatDateTime, formatListTime, formatPhone, formatTime, relativeTime, ROLE_LABELS,
} from '../lib/format';

interface DetailData { conversation: any; contact: any; messages: any[]; notes: any[]; assignments: any[]; labels: any[]; }
const FILTERS = [
  { key: 'all', label: 'Todas', icon: InboxIcon }, { key: 'unread', label: 'Não lidas', icon: MailOpen },
  { key: 'open', label: 'Em atendimento', icon: MessageCircle }, { key: 'waiting', label: 'Aguardando', icon: Clock },
  { key: 'ai', label: 'Com IA', icon: Bot }, { key: 'mine', label: 'Comigo', icon: User },
  { key: 'closed', label: 'Finalizadas', icon: CheckCircle2 }, { key: 'important', label: 'Importantes', icon: Star },
];

function mediaLabel(type: string) { return ({ image: 'Imagem', video: 'Vídeo', audio: 'Áudio', document: 'Documento', sticker: 'Figurinha' } as Record<string, string>)[type] || 'Mídia'; }

/* ------------------------------- Painel do cliente ------------------------------- */
function ContactPanel({ detail, canReply, busy, onClose, onAddNote, onAddLabel, onRemoveLabel, categories, onChangeCategory }: {
  detail: DetailData; canReply: boolean; busy: boolean; onClose?: () => void; categories: any[];
  onAddNote: (content: string) => Promise<boolean>; onAddLabel: (label: string) => Promise<boolean>; onRemoveLabel: (label: string) => Promise<boolean>; onChangeCategory: (cid: string | null) => void;
}) {
  const [note, setNote] = useState(''); const [label, setLabel] = useState('');
  const c = detail.contact; const conv = detail.conversation;
  const tags: string[] = (() => { try { return JSON.parse(c.tags || '[]'); } catch { return []; } })();
  return (
    <div className="flex h-full flex-col bg-ink-900/60">
      <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink-100"><Info size={16} className="text-brand-400" /> Informações do cliente</div>
        {onClose && <button onClick={onClose} aria-label="Fechar informações" className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-700 hover:text-ink-100"><X size={17} /></button>}
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        <div className="text-center">
          <Avatar name={c.name || c.phone} src={c.avatar_url} size="xl" className="mx-auto" />
          <div className="mt-2.5 font-display text-base font-semibold text-ink-50">{c.name || c.phone}</div>
          <div className="mt-0.5 text-xs text-ink-400">{formatPhone(c.phone)}</div>
          <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
            {conv.mode === 'ai' ? <Badge className="border border-sky-500/20 bg-sky-500/10 text-sky-300"><Bot size={12} /> Atendimento com IA</Badge> : <Badge className="border border-brand-500/20 bg-brand-500/10 text-brand-300"><User size={12} /> Atendimento humano</Badge>}
            {conv.is_important ? <Badge className="border border-amber-500/20 bg-amber-500/10 text-amber-300"><Star size={12} /> Importante</Badge> : null}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="surface-2 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-500">Primeiro contato</div><div className="mt-1 text-ink-200">{formatDateTime(c.first_contact_at || c.created_at)}</div></div>
          <div className="surface-2 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-500">Último contato</div><div className="mt-1 text-ink-200">{formatDateTime(c.last_contact_at || conv.last_message_at)}</div></div>
          <div className="surface-2 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-500">E-mail</div><div className="mt-1 truncate text-ink-200">{c.email || 'Não informado'}</div></div>
          <div className="surface-2 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-500">Empresa</div><div className="mt-1 truncate text-ink-200">{c.company || 'Não informado'}</div></div>
        </div>
        {tags.length > 0 && <div><div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-500">Tags do contato</div><div className="flex flex-wrap gap-1.5">{tags.map((t) => <Badge key={t}>{t}</Badge>)}</div></div>}
        {conv.ai_summary && <div><div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-500"><Sparkles size={12} /> Contexto registrado pela IA</div><div className="rounded-xl border border-sky-500/15 bg-sky-500/[.05] p-3 text-xs leading-relaxed text-ink-200">{conv.ai_summary}</div></div>}
        <Link to={`/contatos?contact=${c.id}`} className="flex items-center justify-center gap-2 rounded-xl border border-ink-700 bg-ink-800/70 px-3 py-2.5 text-xs font-medium text-ink-200 transition hover:border-brand-500/30 hover:text-brand-200"><Users size={14} /> Abrir ficha completa do cliente</Link>

        <div>
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink-500">Categoria da conversa</div>
          <CategorySelectInline detail={detail} categories={categories} disabled={!canReply} onChange={onChangeCategory} />
        </div>

        <div>
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink-500">Etiquetas</div>
          <div className="flex flex-wrap gap-1.5">
            {detail.labels.length === 0 && <span className="text-xs text-ink-500">Nenhuma etiqueta.</span>}
            {detail.labels.map((l: any) => <span key={l.id} className="chip border border-brand-500/20 bg-brand-500/10 text-brand-200">{l.label}{canReply && <button onClick={() => void onRemoveLabel(l.label)} aria-label={`Remover ${l.label}`} className="ml-0.5 rounded hover:text-red-300"><X size={11} /></button>}</span>)}
          </div>
          {canReply && <form onSubmit={async (e) => { e.preventDefault(); if (!label.trim()) return; if (await onAddLabel(label.trim())) setLabel(''); }} className="mt-2 flex gap-2"><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Nova etiqueta" maxLength={40} className="field py-2 text-xs" /><Button type="submit" size="sm" variant="secondary" disabled={!label.trim() || busy}><Plus size={13} /></Button></form>}
        </div>

        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-500"><StickyNote size={12} /> Observações internas</div>
          {canReply && <form onSubmit={async (e) => { e.preventDefault(); if (!note.trim()) return; if (await onAddNote(note.trim())) setNote(''); }} className="mb-3 space-y-2"><Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anote algo para a equipe (o cliente não vê)." className="min-h-[70px] text-xs" maxLength={3000} /><Button type="submit" size="sm" variant="secondary" className="w-full" disabled={!note.trim() || busy}>Salvar observação</Button></form>}
          <div className="space-y-2">
            {detail.notes.length === 0 && <div className="text-xs text-ink-500">Nenhuma observação interna.</div>}
            {detail.notes.map((n: any) => (
              <div key={n.id} className="rounded-xl border border-amber-500/15 bg-amber-500/[.045] p-2.5">
                <div className="text-[11px] leading-relaxed text-ink-200 whitespace-pre-wrap break-words">{n.content}</div>
                <div className="mt-1.5 text-[10px] text-ink-500">{n.author_name || 'Sistema'} · {formatDateTime(n.created_at)}</div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink-500">Histórico de atendimento</div>
          {detail.assignments.length === 0 ? <div className="text-xs text-ink-500">Nenhuma transferência registrada.</div> : (
            <div className="space-y-2">
              {detail.assignments.slice(0, 10).map((a: any) => (
                <div key={a.id} className="flex gap-2.5 text-[11px]">
                  <div className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" />
                  <div className="min-w-0"><div className="text-ink-200">{a.assigned_name ? `Atribuída a ${a.assigned_name}` : 'Na fila de atendimento humano'}{a.reason ? <span className="text-ink-400"> · {a.reason}</span> : null}</div><div className="mt-0.5 text-[10px] text-ink-500">{formatDateTime(a.created_at)}{a.assigned_by_name ? ` · por ${a.assigned_by_name}` : ''}</div></div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* Seletor de categoria reutilizado no painel */
function CategorySelectInline({ detail, categories, disabled, onChange }: { detail: DetailData; categories: any[]; disabled: boolean; onChange: (cid: string | null) => void }) {
  const conv = detail.conversation;
  return (
    <div className="relative">
      <select value={conv.category_id || ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled} className="field appearance-none py-2 pr-8 text-xs">
        <option value="">Sem categoria</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-500">▾</span>
    </div>
  );
}

/* ------------------------------- Página ------------------------------- */
export default function InboxPage() {
  const { me, can } = useAuth(); const toast = useToast(); const { subscribe } = useRealtime();
  const [searchParams] = useSearchParams();
  const canReply = can('conversations.reply'); const canAssign = can('conversations.assign');
  const [filter, setFilter] = useState('all'); const [categoryId, setCategoryId] = useState<string | null>(null);
  const [q, setQ] = useState(''); const [debouncedQ, setDebouncedQ] = useState('');
  const [listData, setListData] = useState<any | null>(null); const [listLoading, setListLoading] = useState(true); const [listError, setListError] = useState('');
  const [categories, setCategories] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('id'));
  const selectedIdRef = useRef<string | null>(selectedId);
  const [detail, setDetail] = useState<DetailData | null>(null); const [detailLoading, setDetailLoading] = useState(false); const [detailError, setDetailError] = useState('');
  const [mobileView, setMobileView] = useState<'list' | 'chat'>(searchParams.get('id') ? 'chat' : 'list');
  const [showInfoDesktop, setShowInfoDesktop] = useState(true); const [infoOpen, setInfoOpen] = useState(false);
  const [text, setText] = useState(''); const [sending, setSending] = useState(false); const [uploading, setUploading] = useState(false); const [composerError, setComposerError] = useState('');
  const [replyTo, setReplyTo] = useState<any | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false); const [quickOpen, setQuickOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false); const [transferUser, setTransferUser] = useState(''); const [transferNote, setTransferNote] = useState('');
  const [busy, setBusy] = useState('');
  const [lightbox, setLightbox] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null); const bottomRef = useRef<HTMLDivElement>(null); const detailReq = useRef(0);
  const listTimer = useRef<any>(null); const detailTimer = useRef<any>(null);

  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  useEffect(() => { const t = setTimeout(() => setDebouncedQ(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { const id = searchParams.get('id'); if (id && id !== selectedIdRef.current) { setSelectedId(id); setMobileView('chat'); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [searchParams]);

  const reloadList = useCallback(async (silent = false) => {
    try {
      const params: any = { filter, q: debouncedQ };
      if (filter === 'category' && categoryId) params.category_id = categoryId;
      const d = await api(`/api/conversations${qs(params)}`);
      setListData(d); setListError('');
    } catch (e) { if (!silent) setListError(errorMessage(e)); }
    finally { setListLoading(false); }
  }, [filter, categoryId, debouncedQ]);

  useEffect(() => { setListLoading(true); void reloadList(); }, [reloadList, me?.active_org.id]);

  const loadCategories = useCallback(async () => {
    try { const d = await api<{ items: any[] }>('/api/categories'); setCategories(d.items); } catch { /* mantém anteriores */ }
  }, []);
  useEffect(() => { void loadCategories(); }, [loadCategories]);

  const loadDetail = useCallback(async (id: string, silent = false) => {
    const req = ++detailReq.current;
    if (!silent) { setDetailLoading(true); setDetailError(''); }
    try {
      const d = await api<DetailData>(`/api/conversations/${id}`);
      if (req !== detailReq.current) return;
      setDetail(d); setDetailError('');
    } catch (e) { if (req === detailReq.current && !silent) { setDetail(null); setDetailError(errorMessage(e)); } }
    finally { if (req === detailReq.current && !silent) setDetailLoading(false); }
  }, []);

  const markRead = useCallback(async (id: string) => {
    try { await api(`/api/conversations/${id}/read`, { method: 'POST', json: {} }); } catch { /* ignora */ }
  }, []);

  /* Seleção de conversa */
  useEffect(() => {
    if (!selectedId) { setDetail(null); setDetailLoading(false); return; }
    selectedIdRef.current = selectedId;
    setReplyTo(null); setComposerError(''); setDetail(null); setDetailLoading(true);
    void loadDetail(selectedId);
    void markRead(selectedId).then(() => { clearTimeout(listTimer.current); listTimer.current = setTimeout(() => void reloadList(true), 200); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  /* Tempo real */
  useEffect(() => {
    const scheduleList = () => { clearTimeout(listTimer.current); listTimer.current = setTimeout(() => void reloadList(true), 280); };
    const scheduleDetail = () => { const id = selectedIdRef.current; if (!id) return; clearTimeout(detailTimer.current); detailTimer.current = setTimeout(() => void loadDetail(id, true), 220); };
    const offs = [
      subscribe('message', (d: any) => {
        if (d?.conversation_id && d.conversation_id === selectedIdRef.current) {
          scheduleDetail();
          if (d.message?.direction === 'in') void markRead(d.conversation_id).then(scheduleList);
        }
        scheduleList();
      }),
      subscribe('conversation_update', (d: any) => { if (d?.conversation_id === selectedIdRef.current) scheduleDetail(); scheduleList(); }),
      subscribe('contact_update', () => { scheduleList(); scheduleDetail(); }),
      subscribe('categories_update', () => { void loadCategories(); scheduleList(); }),
      subscribe('ready', () => { scheduleList(); scheduleDetail(); }),
    ];
    return () => { offs.forEach((o) => o()); clearTimeout(listTimer.current); clearTimeout(detailTimer.current); };
  }, [subscribe, reloadList, loadDetail, markRead, loadCategories]);

  /* Auto scroll */
  useEffect(() => { if (detail?.messages?.length) bottomRef.current?.scrollIntoView({ block: 'end' }); }, [detail?.messages.length, selectedId]);

  const pushListTime = () => { clearTimeout(listTimer.current); listTimer.current = setTimeout(() => void reloadList(true), 150); };
  const refreshDetail = async () => { if (selectedIdRef.current) await loadDetail(selectedIdRef.current, true); };

  const changeCategory = async (cid: string | null) => {
    if (!selectedId || !canReply) return;
    try { await api(`/api/conversations/${selectedId}`, { method: 'PATCH', json: { category_id: cid } }); await refreshDetail(); pushListTime(); toast.success(cid ? 'Conversa movida de categoria.' : 'Categoria removida.'); }
    catch (e) { toast.error(errorMessage(e)); }
  };

  const filteredItems: any[] = listData?.items || [];
  const counts = listData?.counts || { all: 0, unread: 0, open: 0, waiting: 0, ai: 0, mine: 0, closed: 0, important: 0, custom: {} };
  const operators: any[] = listData?.operators || [];
  const quickReplies: any[] = listData?.quick_replies || [];

  const selectConversation = (id: string) => { setSelectedId(id); setMobileView('chat'); if (window.innerWidth < 1536) setInfoOpen(false); };
  const changeFilter = (key: string) => { setFilter(key); if (key !== 'category') setCategoryId(null); setListData((d: any) => d ? { ...d } : d); };
  const changeCustomCategory = (id: string) => { setCategoryId(id); setFilter('category'); };

  /* ------------------------------- Envio ------------------------------- */
  const sendText = async () => {
    const content = text.trim(); const id = selectedId; if (!id || !content || sending || uploading) return;
    if (detail?.conversation.status === 'closed') { setComposerError('Esta conversa está finalizada. Reabra antes de responder.'); return; }
    setSending(true); setComposerError('');
    try {
      await api(`/api/conversations/${id}/messages`, { method: 'POST', json: { content, reply_to_id: replyTo?.id || null } });
      setText(''); setReplyTo(null); setEmojiOpen(false); setQuickOpen(false);
      await loadDetail(id, true); pushListTime();
    } catch (e) { setComposerError(errorMessage(e)); }
    finally { setSending(false); }
  };

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''; const id = selectedId;
    if (!file || !id) return;
    if (file.size > 25 * 1024 * 1024) { setComposerError('O arquivo excede o limite de 25 MB do WhatsApp.'); return; }
    if (detail?.conversation.status === 'closed') { setComposerError('Esta conversa está finalizada. Reabra antes de enviar arquivos.'); return; }
    setUploading(true); setComposerError('');
    try {
      const up = await uploadFile(file);
      await api(`/api/conversations/${id}/messages`, { method: 'POST', json: { type: up.type, content: text.trim(), media_url: up.url, reply_to_id: replyTo?.id || null } });
      setText(''); setReplyTo(null); setEmojiOpen(false); setQuickOpen(false);
      await loadDetail(id, true); pushListTime();
    } catch (err) { setComposerError(errorMessage(err)); }
    finally { setUploading(false); }
  };

  /* ------------------------------- Ações ------------------------------- */
  const runAction = async (name: string, fn: () => Promise<void>) => {
    if (busy || !selectedId) return;
    setBusy(name);
    try { await fn(); await refreshDetail(); pushListTime(); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(''); }
  };
  const takeover = () => runAction('takeover', async () => { await api(`/api/conversations/${selectedId}/takeover`, { method: 'POST', json: {} }); toast.success('Você assumiu o atendimento. A IA fica pausada nesta conversa.'); });
  const returnAi = () => { if (!window.confirm('Devolver esta conversa para a IA? As próximas mensagens do cliente serão respondidas automaticamente.')) return; void runAction('returnAi', async () => { await api(`/api/conversations/${selectedId}/return-ai`, { method: 'POST', json: {} }); toast.success('Conversa devolvida para a IA.'); }); };
  const closeConv = () => { if (!window.confirm('Finalizar esta conversa? O histórico é preservado e você pode reabrir depois.')) return; void runAction('close', async () => { await api(`/api/conversations/${selectedId}/close`, { method: 'POST', json: {} }); toast.success('Conversa finalizada.'); }); };
  const reopenConv = () => runAction('reopen', async () => { await api(`/api/conversations/${selectedId}/reopen`, { method: 'POST', json: {} }); toast.success('Conversa reaberta.'); });
  const toggleStar = () => runAction('star', async () => { await api(`/api/conversations/${selectedId}`, { method: 'PATCH', json: { is_important: !detail?.conversation.is_important } }); });
  const confirmTransfer = async () => {
    if (!transferUser) { toast.error('Selecione um operador.'); return; }
    setBusy('transfer');
    try {
      await api(`/api/conversations/${selectedId}/transfer`, { method: 'POST', json: { user_id: transferUser, note: transferNote.trim() } });
      toast.success('Conversa transferida.'); setTransferOpen(false); setTransferUser(''); setTransferNote('');
      await refreshDetail(); pushListTime();
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(''); }
  };
  const addNote = async (content: string): Promise<boolean> => {
    if (!selectedId) return false;
    try { await api(`/api/conversations/${selectedId}/notes`, { method: 'POST', json: { content } }); await refreshDetail(); return true; }
    catch (e) { toast.error(errorMessage(e)); return false; }
  };
  const addLabel = async (label: string): Promise<boolean> => {
    if (!selectedId) return false;
    try { await api(`/api/conversations/${selectedId}/labels`, { method: 'POST', json: { label } }); await refreshDetail(); return true; }
    catch (e) { toast.error(errorMessage(e)); return false; }
  };
  const removeLabel = async (label: string): Promise<boolean> => {
    if (!selectedId) return false;
    try { await api(`/api/conversations/${selectedId}/labels/${encodeURIComponent(label)}`, { method: 'DELETE' }); await refreshDetail(); return true; }
    catch (e) { toast.error(errorMessage(e)); return false; }
  };

  const conv = detail?.conversation; const contact = detail?.contact;
  const canReturnAi = canAssign && conv && (!conv.assigned_to || conv.assigned_to === me?.user.id || me?.permissions.includes('settings.manage'));
  const openInfo = () => { if (window.innerWidth >= 1536) setShowInfoDesktop((v) => !v); else setInfoOpen(true); };

  const groupedMessages = useMemo(() => {
    const groups: { day: string; msgs: any[] }[] = [];
    for (const m of detail?.messages || []) {
      const d = dayLabel(m.created_at);
      const last = groups[groups.length - 1];
      if (last && last.day === d) last.msgs.push(m); else groups.push({ day: d, msgs: [m] });
    }
    return groups;
  }, [detail?.messages]);

  const renderMessage = (m: any) => {
    const out = m.direction === 'out'; const isMedia = m.type !== 'text';
    return (
      <div key={m.id} className={cn('group flex w-full', out ? 'justify-end' : 'justify-start')}>
        <div className={cn('relative max-w-[88%] rounded-2xl px-2.5 py-2 text-sm shadow-sm sm:max-w-[74%]', out ? 'rounded-br-md border border-brand-500/20 bg-[#0e3a29] text-ink-50' : 'rounded-bl-md border border-ink-700/70 bg-ink-800 text-ink-100', m.type === 'sticker' && 'border-0 bg-transparent p-0 shadow-none')}>
          {out && m.type !== 'sticker' && <div className="mb-1 flex items-center gap-1 px-0.5 text-[10px] font-medium text-brand-300/90">{m.sent_by_ai ? <><Sparkles size={11} /> Assistente IA</> : m.sent_by_user ? <><User size={11} /> {m.sender_name || 'Operador'}</> : <><Zap size={11} /> Automação</>}</div>}
          {m.reply_content !== null && m.reply_content !== undefined || m.reply_type ? (
            <div className="mb-1.5 rounded-lg border-l-2 border-brand-400/70 bg-black/20 px-2 py-1.5 text-[11px] leading-snug text-ink-300">
              <div className="font-semibold text-brand-300/90">{m.reply_direction === 'out' ? 'Você' : (contact?.name || 'Cliente')}</div>
              <div className="line-clamp-2">{m.reply_type && m.reply_type !== 'text' ? `[${mediaLabel(m.reply_type)}] ` : ''}{m.reply_content || 'Mensagem'}</div>
            </div>
          ) : null}
          {m.media_url && m.type === 'image' && (
            <div className="relative overflow-hidden rounded-xl">
              <img src={m.media_url} alt={m.caption || 'Imagem recebida'} className="max-h-[340px] w-auto max-w-full cursor-zoom-in object-cover" onClick={() => setLightbox(m.media_url)} loading="lazy" />
              <a href={`${m.media_url}?download=1`} className="absolute right-2 top-2 rounded-lg bg-black/60 p-1.5 text-white backdrop-blur transition hover:bg-black/80" title="Baixar imagem" aria-label="Baixar imagem"><Download size={14} /></a>
            </div>
          )}
          {m.media_url && m.type === 'sticker' && <img src={m.media_url} alt="Figurinha" className="h-36 w-36 object-contain drop-shadow-lg" loading="lazy" />}
          {m.media_url && m.type === 'video' && <video controls preload="metadata" className="max-h-[340px] w-full max-w-[320px] rounded-xl bg-black" src={m.media_url} />}
          {m.media_url && m.type === 'audio' && (
            <div>
              <audio controls preload="metadata" className="h-10 w-[240px] max-w-full sm:w-[280px]" src={m.media_url} />
              {m.transcript && <p className="mt-1.5 max-w-[280px] rounded-lg bg-black/20 px-2.5 py-2 text-[12px] leading-relaxed text-ink-200"><span className="mr-1 text-[10px] uppercase tracking-wider text-ink-400">Transcrição</span><br />{m.transcript}</p>}
            </div>
          )}
          {m.media_url && m.type === 'document' && (
            <a href={`${m.media_url}?download=1`} className="flex items-center gap-2.5 rounded-xl bg-black/20 p-2.5 transition hover:bg-black/30">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-brand-300"><FileText size={19} /></div>
              <div className="min-w-0 flex-1"><div className="truncate text-xs font-medium text-ink-100">{m.media_name || 'Documento'}</div><div className="text-[10px] text-ink-400">{formatBytes(m.media_size)} · clique para baixar</div></div>
              <Download size={15} className="shrink-0 text-ink-300" />
            </a>
          )}
          {isMedia && !m.media_url && m.type !== 'text' && <div className="flex items-center gap-2 rounded-xl bg-black/20 px-3 py-2 text-xs text-ink-300"><AlertCircle size={14} /> {mediaLabel(m.type)} não disponível para download.</div>}
          {m.type === 'text' && <p className="whitespace-pre-wrap break-words px-0.5 leading-relaxed">{m.content || (m.type === 'document' ? '[Documento]' : '')}</p>}
          {isMedia && (m.caption || m.content) && m.type !== 'sticker' && <p className="mt-1.5 whitespace-pre-wrap break-words px-0.5 text-sm leading-relaxed">{m.caption || m.content}</p>}
          {m.status === 'failed' && <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-red-500/10 px-2 py-1.5 text-[11px] leading-snug text-red-200"><AlertCircle size={12} className="mt-0.5 shrink-0" /> Não enviada: {m.error || 'falha no envio'}</div>}
          {m.type !== 'sticker' && (
            <div className={cn('mt-1 flex items-center justify-end gap-1.5 px-0.5 text-[10px]', out ? 'text-brand-100/60' : 'text-ink-500')}>
              {m.status === 'failed' ? <AlertCircle size={11} className="text-red-300" /> : out ? (m.status === 'read' || m.status === 'delivered' ? <CheckCheck size={12} /> : <Check size={12} />) : null}
              <span>{formatTime(m.created_at)}</span>
              {canReply && <button type="button" onClick={() => { setReplyTo(m); setComposerError(''); }} title="Responder a esta mensagem" aria-label="Responder a esta mensagem" className="rounded p-0.5 opacity-70 transition hover:bg-white/10 hover:opacity-100"><CornerUpLeft size={12} /></button>}
            </div>
          )}
        </div>
      </div>
    );
  };

  const filterButton = (key: string, label: string, Icon: any, count: number) => (
    <button key={key} type="button" onClick={() => changeFilter(key)} className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition', filter === key ? 'bg-brand-500/10 text-brand-200 shadow-[inset_0_0_0_1px_rgba(52,211,128,.16)]' : 'text-ink-300 hover:bg-ink-800/70 hover:text-ink-100')}>
      <Icon size={15} className="shrink-0 opacity-80" /><span className="min-w-0 flex-1 truncate">{label}</span><span className={cn('rounded-full px-1.5 py-0.5 text-[10px]', filter === key ? 'bg-brand-500/15 text-brand-200' : 'bg-ink-700/70 text-ink-400')}>{count}</span>
    </button>
  );

  return (
    <div className="flex h-[calc(100dvh-56px)] overflow-hidden md:h-[calc(100dvh-64px)]">
      {/* Filtros desktop */}
      <aside className="hidden w-[210px] shrink-0 flex-col border-r border-ink-800/80 bg-ink-900/50 xl:w-[228px] lg:flex">
        <div className="border-b border-ink-800/80 px-4 py-4"><h2 className="font-display text-sm font-semibold text-ink-100">Filtros</h2><p className="mt-0.5 text-[11px] text-ink-500">Organize seu atendimento</p></div>
        <div className="scrollbar-none flex-1 space-y-0.5 overflow-y-auto p-2.5">
          {FILTERS.map((f) => filterButton(f.key, f.label, f.icon, counts[f.key] || 0))}
          <div className="px-3 pb-1.5 pt-4 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-500">Categorias</div>
          {categories.length === 0 && <div className="px-3 py-2 text-[11px] text-ink-500">Nenhuma categoria criada.</div>}
          {categories.map((c) => (
            <button key={c.id} type="button" onClick={() => changeCustomCategory(c.id)} className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition', filter === 'category' && categoryId === c.id ? 'bg-brand-500/10 text-brand-200 shadow-[inset_0_0_0_1px_rgba(52,211,128,.16)]' : 'text-ink-300 hover:bg-ink-800/70 hover:text-ink-100')}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c.color || '#34d380' }} /><span className="min-w-0 flex-1 truncate">{c.name}</span><span className="rounded-full bg-ink-700/70 px-1.5 py-0.5 text-[10px] text-ink-400">{counts.custom?.[c.id] || 0}</span>
            </button>
          ))}
        </div>
      </aside>

      {/* Lista de conversas */}
      <aside className={cn('w-full shrink-0 flex-col border-r border-ink-800/80 bg-ink-900/25 md:flex md:w-[318px] lg:w-[338px] xl:w-[350px]', mobileView === 'list' ? 'flex' : 'hidden')}>
        <div className="border-b border-ink-800/80 p-3">
          <div className="scrollbar-none -mx-1 mb-2.5 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" onClick={() => changeFilter(f.key)} className={cn('chip shrink-0 border px-3 py-1.5', filter === f.key ? 'border-brand-500/30 bg-brand-500/10 text-brand-200' : 'border-ink-700 bg-ink-850/70 text-ink-300')}>
                <f.icon size={12} />{f.label}<span className="opacity-60">{counts[f.key] || 0}</span>
              </button>
            ))}
            {categories.map((c) => (
              <button key={c.id} type="button" onClick={() => changeCustomCategory(c.id)} className={cn('chip shrink-0 border px-3 py-1.5', filter === 'category' && categoryId === c.id ? 'border-brand-500/30 bg-brand-500/10 text-brand-200' : 'border-ink-700 bg-ink-850/70 text-ink-300')}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c.color || '#34d380' }} />{c.name}<span className="opacity-60">{counts.custom?.[c.id] || 0}</span>
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <div className="relative flex-1"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nome, telefone ou mensagem" className="field py-2 pl-9 text-xs" /></div>
            <Button variant="secondary" size="icon" onClick={() => void reloadList()} title="Atualizar lista" aria-label="Atualizar lista"><RefreshCw size={15} className={listLoading ? 'animate-spin' : ''} /></Button>
          </div>
          <div className="mt-2 flex items-center justify-between px-0.5 text-[11px] text-ink-500"><span>{filter === 'category' ? (categories.find((c) => c.id === categoryId)?.name || 'Categoria') : FILTERS.find((f) => f.key === filter)?.label} · {filteredItems.length} conversa(s)</span>{debouncedQ && <button onClick={() => setQ('')} className="text-brand-300 hover:text-brand-200">Limpar busca</button>}</div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {listLoading && !listData ? <LoadingState label="Carregando conversas..." /> : listError ? <ErrorState message={listError} onRetry={() => void reloadList()} /> : filteredItems.length === 0 ? (
            <EmptyState icon={MessageCircle} title={debouncedQ ? 'Nenhuma conversa encontrada' : 'Nenhuma conversa neste filtro'} description={debouncedQ ? 'Tente outro termo de busca.' : 'Quando um cliente enviar uma mensagem, a conversa aparece aqui.'} />
          ) : filteredItems.map((c) => {
            const active = c.id === selectedId; const st = CONV_STATUS[c.status] || CONV_STATUS.open; const unread = c.unread_count > 0;
            return (
              <button key={c.id} type="button" onClick={() => selectConversation(c.id)} className={cn('relative flex w-full items-start gap-3 border-b border-ink-800/60 px-3 py-3 text-left transition hover:bg-ink-800/40', active && 'bg-brand-500/[.075]')}>
                {active && <span className="absolute inset-y-0 left-0 w-[3px] bg-brand-400" />}
                <Avatar name={c.contact_name || c.contact_phone} src={c.contact_avatar} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><span className={cn('min-w-0 flex-1 truncate text-[13px]', unread ? 'font-bold text-ink-50' : 'font-semibold text-ink-100')}>{c.contact_name || c.contact_phone}</span><span className={cn('shrink-0 text-[10px]', unread ? 'font-semibold text-brand-300' : 'text-ink-500')}>{formatListTime(c.last_message_at)}</span></div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    {c.last_message_from === 'agent' && <CheckCheck size={12} className="shrink-0 text-ink-500" />}
                    <span className={cn('line-clamp-2 min-w-0 flex-1 text-xs leading-snug', unread ? 'text-ink-200' : 'text-ink-400')}>{c.last_message_preview || 'Sem mensagens'}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className={cn('chip px-1.5 py-0.5 text-[10px]', c.mode === 'ai' ? 'border border-sky-500/20 bg-sky-500/10 text-sky-300' : 'border border-brand-500/20 bg-brand-500/10 text-brand-300')}>{c.mode === 'ai' ? <><Bot size={10} /> IA</> : <><User size={10} /> {c.assigned_name ? c.assigned_name.split(' ')[0] : 'Humano'}</>}</span>
                    {c.status !== 'open' && <span className={cn('chip px-1.5 py-0.5 text-[10px]', st.cls)}>{st.label}</span>}
                    {c.category_name && <span className="chip max-w-[110px] truncate bg-ink-800 px-1.5 py-0.5 text-[10px] text-ink-300"><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: c.category_color || '#34d380' }} />{c.category_name}</span>}
                    {c.is_important ? <Star size={11} className="fill-amber-400 text-amber-400" /> : null}
                    {unread && <span className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-500 px-1 text-[10px] font-bold text-ink-950">{c.unread_count > 99 ? '99+' : c.unread_count}</span>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Conversa selecionada */}
      <section className={cn('min-w-0 flex-1 flex-col bg-ink-950/40 md:flex', mobileView === 'chat' ? 'flex' : 'hidden', showInfoDesktop && selectedId && '2xl:mr-[296px]')}>
        {!selectedId ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl border border-ink-700/70 bg-ink-850 text-brand-400/80"><MessageCircle size={28} /></div>
            <h2 className="font-display text-lg font-semibold text-ink-100">Selecione uma conversa</h2>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-400">Escolha uma conversa na lista para ver o histórico completo, responder, assumir o atendimento ou devolver para a IA.</p>
          </div>
        ) : detailLoading && !detail ? (
          <div className="flex h-full items-center justify-center"><LoadingState label="Abrindo conversa..." /></div>
        ) : detailError && !detail ? (
          <div className="flex h-full items-center justify-center"><ErrorState message={detailError} onRetry={() => void loadDetail(selectedId)} /></div>
        ) : detail && conv && contact ? (
          <>
            {/* Cabeçalho do chat */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-800/80 bg-ink-900/70 px-2.5 py-2.5 backdrop-blur sm:px-4">
              <div className="flex min-w-0 flex-1 basis-[190px] items-center gap-2.5">
                <button onClick={() => setMobileView('list')} aria-label="Voltar para conversas" className="rounded-lg p-1.5 text-ink-300 hover:bg-ink-700 hover:text-ink-100 md:hidden"><ArrowLeft size={19} /></button>
                <Avatar name={contact.name || contact.phone} src={contact.avatar_url} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><h2 className="truncate text-sm font-semibold text-ink-50">{contact.name || contact.phone}</h2><span className={cn('chip hidden px-1.5 py-0.5 text-[10px] sm:inline-flex', conv.mode === 'ai' ? 'border border-sky-500/20 bg-sky-500/10 text-sky-300' : 'border border-brand-500/20 bg-brand-500/10 text-brand-300')}>{conv.mode === 'ai' ? <><Bot size={11} /> IA</> : <><User size={11} /> {conv.assigned_name || 'Fila humana'}</>}</span></div>
                  <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-ink-400"><span>{formatPhone(contact.phone)}</span>{conv.instance_name && <><span>·</span><span className="truncate">{conv.instance_name}</span></>}{conv.status === 'waiting' && <><span>·</span><span className="text-amber-300">Aguardando atendente</span></>}{conv.status === 'closed' && <><span>·</span><span>Finalizada</span></>}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1 sm:gap-1.5">
                {canReply && (
                  <div className="relative hidden xl:block">
                    <select value={conv.category_id || ''} onChange={(e) => void changeCategory(e.target.value || null)} title="Mover para categoria" className="field h-8 max-w-[150px] appearance-none py-0 pr-7 text-[11px]">
                      <option value="">Sem categoria</option>
                      {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                )}
                {canReply && <button onClick={() => void toggleStar()} title={conv.is_important ? 'Remover importância' : 'Marcar como importante'} aria-label="Marcar como importante" className={cn('rounded-lg p-2 transition hover:bg-ink-700', conv.is_important ? 'text-amber-400' : 'text-ink-400 hover:text-ink-100')}><Star size={17} className={conv.is_important ? 'fill-amber-400' : ''} /></button>}
                {canAssign && conv.mode === 'ai' && <Button size="sm" onClick={() => void takeover()} loading={busy === 'takeover'} title="Assumir atendimento"><UserCheck size={15} /><span className="hidden 2xl:inline">Assumir</span></Button>}
                {canAssign && conv.mode === 'human' && canReturnAi && conv.status !== 'closed' && <Button size="sm" variant="secondary" onClick={returnAi} loading={busy === 'returnAi'} title="Devolver para a IA"><Bot size={15} /><span className="hidden 2xl:inline">Devolver à IA</span></Button>}
                {canAssign && conv.status !== 'closed' && <Button size="sm" variant="secondary" onClick={() => { setTransferUser(''); setTransferNote(''); setTransferOpen(true); }} title="Transferir para operador"><Share2 size={15} /><span className="hidden 2xl:inline">Transferir</span></Button>}
                {canReply && (conv.status === 'closed' ? <Button size="sm" variant="secondary" onClick={reopenConv} loading={busy === 'reopen'} title="Reabrir conversa"><RotateCcw size={15} /><span className="hidden 2xl:inline">Reabrir</span></Button> : <Button size="sm" variant="secondary" onClick={closeConv} loading={busy === 'close'} title="Finalizar conversa"><CheckCircle2 size={15} /><span className="hidden 2xl:inline">Finalizar</span></Button>)}
                <button onClick={openInfo} title="Informações do cliente" aria-label="Informações do cliente" className="rounded-lg p-2 text-ink-400 transition hover:bg-ink-700 hover:text-ink-100"><Info size={18} /></button>
              </div>
            </div>

            {/* Mensagens */}
            <div className="chat-bg flex-1 overflow-y-auto px-3 py-4 sm:px-5">
              {detail.messages.length === 0 ? <div className="flex h-full items-center justify-center text-xs text-ink-500">Nenhuma mensagem nesta conversa.</div> : groupedMessages.map((g) => (
                <React.Fragment key={g.day}>
                  <div className="my-3 flex justify-center"><span className="rounded-full border border-ink-700/70 bg-ink-900/80 px-3 py-1 text-[10px] font-medium text-ink-400 backdrop-blur">{g.day}</span></div>
                  <div className="space-y-2">{g.msgs.map((m) => renderMessage(m))}</div>
                </React.Fragment>
              ))}
              <div ref={bottomRef} className="h-1" />
            </div>

            {/* Compositor */}
            {conv.status === 'closed' ? (
              <div className="flex flex-col items-center justify-between gap-2 border-t border-ink-800/80 bg-ink-900/70 px-4 py-3 sm:flex-row">
                <div className="text-xs text-ink-400">Esta conversa está finalizada. O histórico foi preservado.</div>
                {canReply && <Button size="sm" variant="secondary" onClick={reopenConv} loading={busy === 'reopen'}><RotateCcw size={14} /> Reabrir conversa</Button>}
              </div>
            ) : canReply ? (
              <div className="relative border-t border-ink-800/80 bg-ink-900/80 px-2.5 pb-[max(10px,env(safe-area-inset-bottom))] pt-2.5 sm:px-4">
                {replyTo && (
                  <div className="mb-2 flex items-start gap-2 rounded-xl border border-brand-500/20 bg-brand-500/[.06] px-3 py-2">
                    <CornerUpLeft size={14} className="mt-0.5 shrink-0 text-brand-300" />
                    <div className="min-w-0 flex-1"><div className="text-[11px] font-semibold text-brand-300">Respondendo a {replyTo.direction === 'out' ? 'você' : (contact.name || 'cliente')}</div><div className="line-clamp-1 text-[11px] text-ink-300">{replyTo.type !== 'text' ? `[${mediaLabel(replyTo.type)}] ` : ''}{replyTo.content || replyTo.caption || 'Mídia'}</div></div>
                    <button onClick={() => setReplyTo(null)} aria-label="Cancelar resposta" className="rounded p-0.5 text-ink-400 hover:text-ink-100"><X size={14} /></button>
                  </div>
                )}
                {composerError && <div className="mb-2 flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/[.08] px-3 py-2 text-xs leading-relaxed text-red-200"><AlertCircle size={14} className="mt-0.5 shrink-0" /><span className="flex-1">{composerError}</span><button onClick={() => setComposerError('')} aria-label="Fechar erro"><X size={13} /></button></div>}
                {emojiOpen && (
                  <div className="absolute bottom-full left-3 z-20 mb-2 w-[min(312px,calc(100vw-24px))] rounded-2xl border border-ink-700 bg-ink-800 p-2.5 shadow-2xl">
                    <div className="grid grid-cols-8 gap-1">{EMOJIS.map((e, i) => <button key={`${e}-${i}`} type="button" onClick={() => { setText((t) => t + e); }} className="rounded-lg p-1.5 text-lg transition hover:bg-ink-700">{e}</button>)}</div>
                  </div>
                )}
                {quickOpen && (
                  <div className="absolute bottom-full left-3 z-20 mb-2 w-[min(340px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 shadow-2xl">
                    <div className="flex items-center justify-between border-b border-ink-700/70 px-3.5 py-2.5"><span className="text-xs font-semibold text-ink-100">Respostas rápidas</span><button onClick={() => setQuickOpen(false)} aria-label="Fechar respostas rápidas"><X size={14} className="text-ink-400" /></button></div>
                    <div className="max-h-[260px] overflow-y-auto p-1.5">
                      {quickReplies.length === 0 ? <div className="px-3 py-4 text-center text-[11px] leading-relaxed text-ink-400">Nenhuma resposta rápida cadastrada.{can('settings.manage') ? <> Configure em <Link to="/configuracoes?tab=quick" className="text-brand-300 underline">Configurações</Link>.</> : ' Peça ao administrador para configurar.'}</div> : quickReplies.map((r: any) => (
                        <button key={r.id} type="button" onClick={() => { setText((t) => t ? t + (t.endsWith(' ') ? '' : ' ') + r.content : r.content); setQuickOpen(false); }} className="w-full rounded-xl px-3 py-2.5 text-left transition hover:bg-ink-700/70"><div className="text-[11px] font-semibold text-brand-300">/{r.shortcut}</div><div className="line-clamp-2 text-xs text-ink-200">{r.content}</div></button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-end gap-1.5 sm:gap-2">
                  <div className="flex items-center gap-0.5">
                    <button type="button" onClick={() => { setQuickOpen((v) => !v); setEmojiOpen(false); }} title="Respostas rápidas" aria-label="Respostas rápidas" className="rounded-xl p-2.5 text-ink-400 transition hover:bg-ink-700 hover:text-brand-300"><Zap size={18} /></button>
                    <button type="button" onClick={() => { setEmojiOpen((v) => !v); setQuickOpen(false); }} title="Emojis" aria-label="Emojis" className="rounded-xl p-2.5 text-ink-400 transition hover:bg-ink-700 hover:text-amber-300"><Smile size={18} /></button>
                    <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading || sending} title="Anexar foto, vídeo, áudio ou documento" aria-label="Anexar arquivo" className="rounded-xl p-2.5 text-ink-400 transition hover:bg-ink-700 hover:text-sky-300 disabled:opacity-40">{uploading ? <Spinner className="h-[18px] w-[18px]" /> : <Paperclip size={18} />}</button>
                    <input ref={fileRef} type="file" className="hidden" accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip" onChange={onPickFile} />
                  </div>
                  <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendText(); } }} rows={1} maxLength={4096} placeholder={uploading ? 'Enviando arquivo...' : 'Digite uma mensagem...'} className="field max-h-32 min-h-[44px] flex-1 resize-none py-3 text-sm leading-relaxed" />
                  <Button type="button" size="icon" className="h-11 w-11 shrink-0" onClick={() => void sendText()} loading={sending} disabled={uploading || sending || !text.trim()} title="Enviar mensagem" aria-label="Enviar mensagem"><Send size={18} /></Button>
                </div>
                <div className="mt-1.5 px-1 text-[10px] text-ink-500">Enter envia · Shift+Enter quebra linha{uploading ? ' · enviando mídia...' : ''}</div>
              </div>
            ) : (
              <div className="border-t border-ink-800/80 bg-ink-900/70 px-4 py-3 text-center text-xs text-ink-400">Você tem acesso somente de leitura nesta conversa.</div>
            )}

            {/* Painel do cliente: coluna fixa em telas muito largas */}
            {showInfoDesktop && (
              <div className="fixed bottom-0 right-0 top-16 z-20 hidden w-[296px] border-l border-ink-800/80 2xl:block">
                <ContactPanel detail={detail} canReply={canReply} busy={Boolean(busy)} categories={categories} onChangeCategory={(cid) => void changeCategory(cid)} onAddNote={addNote} onAddLabel={addLabel} onRemoveLabel={removeLabel} />
              </div>
            )}
          </>
        ) : null}
      </section>

      {/* Painel do cliente em overlay (tablet/celular) */}
      {infoOpen && detail && selectedId && (
        <div className="fixed inset-0 z-[80] flex justify-end bg-black/70 backdrop-blur-sm 2xl:hidden animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setInfoOpen(false); }}>
          <div className="h-full w-full max-w-[400px] border-l border-ink-700 bg-ink-900 shadow-2xl animate-fade-up">
            <ContactPanel detail={detail} canReply={canReply} busy={Boolean(busy)} onClose={() => setInfoOpen(false)} categories={categories} onChangeCategory={(cid) => { void changeCategory(cid); }} onAddNote={addNote} onAddLabel={addLabel} onRemoveLabel={removeLabel} />
          </div>
        </div>
      )}

      {/* Modal transferir */}
      <Modal open={transferOpen} onClose={() => { if (busy !== 'transfer') setTransferOpen(false); }} title="Transferir atendimento" description="Escolha o operador que vai continuar a conversa. Todo o histórico e o contexto são preservados." size="sm"
        footer={<><Button variant="secondary" onClick={() => setTransferOpen(false)} disabled={busy === 'transfer'}>Cancelar</Button><Button onClick={() => void confirmTransfer()} loading={busy === 'transfer'} disabled={!transferUser}>Transferir</Button></>}>
        <div className="space-y-4">
          <div><span className="label">Operador de destino</span><Select value={transferUser} onChange={(e) => setTransferUser(e.target.value)}><option value="">Selecione...</option>{operators.filter((o) => o.id !== conv?.assigned_to).map((o) => <option key={o.id} value={o.id}>{o.name} · {ROLE_LABELS[o.role] || o.role}</option>)}</Select></div>
          <div><span className="label">Observação (opcional)</span><Textarea value={transferNote} onChange={(e) => setTransferNote(e.target.value)} placeholder="Ex.: cliente pronto para fechamento, aguardando proposta." maxLength={500} /></div>
          <Notice tone="info">Ao transferir, a conversa passa para atendimento humano e a IA deixa de responder automaticamente.</Notice>
        </div>
      </Modal>

      {/* Lightbox de imagem */}
      <Modal open={Boolean(lightbox)} onClose={() => setLightbox(null)} title="Visualizar imagem" size="xl" footer={lightbox ? <a href={`${lightbox}?download=1`} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-ink-600 px-4 text-sm font-medium text-ink-200 transition hover:bg-ink-700"><Download size={15} /> Baixar imagem</a> : undefined}>
        {lightbox && <img src={lightbox} alt="Imagem da conversa" className="mx-auto max-h-[72dvh] rounded-xl object-contain" />}
      </Modal>
    </div>
  );
}
