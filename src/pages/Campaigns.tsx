import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Clock, Eye, Megaphone, Paperclip, Pause, Play, RefreshCw, Send, Trash2, Upload, Users, X } from 'lucide-react';
import { api, errorMessage, uploadFile } from '../lib/api';
import { useToast } from '../components/toast';
import { Badge, Button, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader, Select, Textarea } from '../components/ui';
import { cn, formatDateTime, formatPhone } from '../lib/format';

interface Campaign {
  id: string; name: string; instance_id: string; instance_name?: string; instance_phone?: string; status: string;
  message_mode: string; template: string | null; instructions: string | null; fallback_template: string | null;
  attachments: { url: string; caption?: string; name?: string }[]; link_text: string | null;
  delay_min: number; delay_max: number; total: number; sent: number; failed: number; pending: number;
  sent_count: number; failed_count: number; running: boolean; created_at: string; finished_at: string | null;
}
interface Attachment { url: string; type: string; mime: string; name: string }

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Rascunho', cls: 'border-ink-600 bg-ink-800 text-ink-300' },
  running: { label: 'Enviando', cls: 'border-sky-500/20 bg-sky-500/10 text-sky-300' },
  paused: { label: 'Pausado', cls: 'border-amber-500/20 bg-amber-500/10 text-amber-300' },
  done: { label: 'Concluído', cls: 'border-brand-500/20 bg-brand-500/10 text-brand-300' },
  failed: { label: 'Interrompido', cls: 'border-red-500/20 bg-red-500/10 text-red-300' },
};

export default function CampaignsPage() {
  const toast = useToast();
  const [items, setItems] = useState<Campaign[]>([]);
  const [instances, setInstances] = useState<any[]>([]);
  const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState({
    name: '', instance_id: '', numbers_text: '', message_mode: 'ai', instructions: '',
    template: '', fallback_template: '', link_text: '', delay_min: '10', delay_max: '25',
  });
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false); const [formError, setFormError] = useState('');
  const [preview, setPreview] = useState<string | null>(null); const [previewing, setPreviewing] = useState(false);
  const [detail, setDetail] = useState<{ campaign: Campaign; targets: any[] } | null>(null); const [detailLoading, setDetailLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const d = await api<{ items: Campaign[]; instances: any[] }>('/api/campaigns');
      setItems(d.items); setInstances(d.instances); setError('');
      setForm((f) => ({ ...f, instance_id: f.instance_id || d.instances.find((i) => i.status === 'connected')?.id || d.instances[0]?.id || '' }));
    } catch (e) { if (!silent) setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = setInterval(() => { if (items.some((c) => c.status === 'running' || c.running)) void load(true); }, 4000);
    return () => clearInterval(timer);
  }, [items, load]);

  const onPickFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    try {
      for (const file of files) {
        if (file.size > 25 * 1024 * 1024) { toast.error(`${file.name}: limite de 25 MB por arquivo.`); continue; }
        const up = await uploadFile(file);
        setAttachments((prev) => [...prev, { url: up.url, type: up.type, mime: up.mime, name: up.name }].slice(0, 8));
      }
    } catch (err) { toast.error(errorMessage(err)); }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const create = async () => {
    setFormError('');
    if (!form.instance_id) { setFormError('Selecione o número de WhatsApp que vai enviar as mensagens.'); return; }
    if (!form.numbers_text.trim()) { setFormError('Cole a lista de clientes (um por linha, com nome e telefone).'); return; }
    if (form.message_mode === 'template' && !form.template.trim()) { setFormError('Escreva o modelo de mensagem.'); return; }
    setSaving(true);
    try {
      const d = await api<{ campaign: Campaign }>('/api/campaigns', {
        method: 'POST',
        json: {
          name: form.name, instance_id: form.instance_id, numbers_text: form.numbers_text,
          message_mode: form.message_mode, instructions: form.instructions, template: form.template,
          fallback_template: form.fallback_template, link_text: form.link_text,
          delay_min: Number(form.delay_min), delay_max: Number(form.delay_max),
          attachments: attachments.map((a) => ({ url: a.url })), auto_start: true,
        },
      });
      toast.success(d.campaign?.status === 'running' ? 'Disparo criado e iniciado. A IA já está chamando os clientes.' : 'Disparo criado.');
      setForm({ name: '', instance_id: form.instance_id, numbers_text: '', message_mode: 'ai', instructions: '', template: '', fallback_template: '', link_text: '', delay_min: '10', delay_max: '25' });
      setAttachments([]);
      await load(true);
    } catch (e) { setFormError(errorMessage(e)); }
    finally { setSaving(false); }
  };

  const previewMessage = async () => {
    setPreviewing(true); setPreview(null);
    try {
      const d = await api<{ message: string }>('/api/campaigns/preview', {
        method: 'POST',
        json: { name: 'João', phone: '5551999999999', message_mode: form.message_mode, instructions: form.instructions, template: form.template },
      });
      setPreview(d.message);
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setPreviewing(false); }
  };

  const action = async (c: Campaign, act: 'start' | 'pause' | 'delete') => {
    if (act === 'delete' && !window.confirm(`Excluir o disparo "${c.name}"? As conversas já iniciadas não são apagadas.`)) return;
    setBusy(c.id + act);
    try {
      if (act === 'delete') await api(`/api/campaigns/${c.id}`, { method: 'DELETE' });
      else await api(`/api/campaigns/${c.id}/${act}`, { method: 'POST', json: {} });
      toast.success(act === 'start' ? 'Disparo iniciado/retomado.' : act === 'pause' ? 'Disparo pausado.' : 'Disparo excluído.');
      await load(true);
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(''); }
  };

  const openDetail = async (c: Campaign) => {
    setDetailLoading(true); setDetail({ campaign: c, targets: [] });
    try {
      const d = await api<{ campaign: Campaign; targets: any[] }>(`/api/campaigns/${c.id}`);
      setDetail(d);
    } catch (e) { toast.error(errorMessage(e)); setDetail(null); }
    finally { setDetailLoading(false); }
  };

  const connectedCount = instances.filter((i) => i.status === 'connected').length;

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Megaphone} title="Disparos" subtitle="Envie uma abordagem inicial para uma lista de clientes. A IA escreve a mensagem em nome do escritório, envia anexos e link, e continua a conversa com cada cliente." />

      <div className="mb-5">
        <Notice tone="warning">
          <b>Antes de disparar:</b> use mensagens curtas e naturais, evite listas muito grandes e mantenha um intervalo entre os envios. Isso reduz o risco de bloqueio do WhatsApp. Os clientes que responderem entram em <Link to="/conversations" className="font-medium underline">Conversas</Link> e a IA continua o atendimento.
        </Notice>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="surface p-4 sm:p-6">
          <h2 className="font-display text-base font-semibold text-ink-100">Novo disparo</h2>
          <p className="mt-0.5 text-xs text-ink-400">Os contatos são criados automaticamente no CRM e as conversas ficam com a IA.</p>
          <div className="mt-5 space-y-4">
            {formError && <Notice tone="danger">{formError}</Notice>}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Nome do disparo (opcional)"><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ex.: Atualização de documentos — dezembro" maxLength={120} /></Field>
              <Field label="Número do WhatsApp" hint={connectedCount === 0 ? 'Conecte um número em WhatsApp antes de iniciar.' : 'Só números conectados conseguem enviar.'}>
                <Select value={form.instance_id} onChange={(e) => setForm((f) => ({ ...f, instance_id: e.target.value }))}>
                  {instances.length === 0 && <option value="">Nenhum número cadastrado</option>}
                  {instances.map((i) => <option key={i.id} value={i.id}>{i.name}{i.phone_number ? ` (${formatPhone(i.phone_number)})` : ''}{i.status !== 'connected' ? ' — desconectado' : ''}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Lista de clientes" hint="Um cliente por linha. Pode ser no formato “Nome - 5551999999999”, “5551999999999” ou “Nome, 5551999999999”. Números sem DDI recebem o 55 automaticamente.">
              <Textarea rows={5} value={form.numbers_text} onChange={(e) => setForm((f) => ({ ...f, numbers_text: e.target.value }))} placeholder={'João Silva - 5551999999999\nMaria Souza - 5511988887777\n5551977776666'} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Quem escreve a mensagem de abertura">
                <Select value={form.message_mode} onChange={(e) => setForm((f) => ({ ...f, message_mode: e.target.value }))}>
                  <option value="ai">A IA escreve para cada cliente</option>
                  <option value="template">Usar um modelo fixo</option>
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Intervalo mínimo (s)"><Input type="number" min={3} max={600} value={form.delay_min} onChange={(e) => setForm((f) => ({ ...f, delay_min: e.target.value }))} /></Field>
                <Field label="Intervalo máximo (s)"><Input type="number" min={3} max={600} value={form.delay_max} onChange={(e) => setForm((f) => ({ ...f, delay_max: e.target.value }))} /></Field>
              </div>
            </div>

            {form.message_mode === 'ai' ? (
              <>
                <Field label="Orientações para a IA conduzir a abordagem" hint="Explique o objetivo, o tom e o que ela deve perguntar. Ex.: “Cumprimente conforme o horário, diga que é o Yamonchi do escritório da Dra. Paula, pergunte se a pessoa já sabe como está o processo e avise que há um documento novo para atualização. Não mande tudo de uma vez.”">
                  <Textarea rows={5} value={form.instructions} onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))} placeholder="Ex.: Avise que há um novo documento para atualizar o processo e explique que o link para assinatura será enviado em seguida." maxLength={4000} />
                </Field>
                <Field label="Modelo de reserva (opcional)" hint="Usado se a IA falhar ao gerar a mensagem. Variáveis: {{nome}}, {{primeiro_nome}}, {{telefone}}.">
                  <Textarea rows={2} value={form.fallback_template} onChange={(e) => setForm((f) => ({ ...f, fallback_template: e.target.value }))} placeholder="Oi {{primeiro_nome}}, tudo bem? Aqui é o Yamonchi, do escritório da Dra. Paula." maxLength={2000} />
                </Field>
              </>
            ) : (
              <Field label="Modelo de mensagem" hint="Variáveis disponíveis: {{nome}}, {{primeiro_nome}}, {{telefone}}. Cada cliente recebe a mensagem com os dados dele.">
                <Textarea rows={4} value={form.template} onChange={(e) => setForm((f) => ({ ...f, template: e.target.value }))} placeholder="Oi {{primeiro_nome}}, tudo bem? Aqui é o Yamonchi, do escritório da Dra. Paula Squinal. Você já sabe como está o seu processo?" maxLength={2000} />
              </Field>
            )}

            <Field label="Link extra (opcional)" hint="Enviado como uma segunda mensagem depois da abordagem. Ex.: link de assinatura ou formulário.">
              <Input value={form.link_text} onChange={(e) => setForm((f) => ({ ...f, link_text: e.target.value }))} placeholder="https://..." maxLength={1000} />
            </Field>

            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-200">Anexos (opcional)</div>
              <div className="flex flex-wrap items-center gap-2">
                <input ref={fileRef} type="file" multiple className="hidden" accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip" onChange={(e) => void onPickFiles(e)} />
                <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()} loading={uploading}><Upload size={14} /> Escolher arquivos</Button>
                <span className="text-[11px] text-ink-500">Até 8 arquivos, 25 MB cada. Ex.: documento para assinar, procuração, petição.</span>
              </div>
              {attachments.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {attachments.map((a) => (
                    <div key={a.url} className="flex items-center gap-2 rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2 text-xs text-ink-200">
                      <Paperclip size={13} className="shrink-0 text-brand-400" /><span className="min-w-0 flex-1 truncate">{a.name}</span>
                      <button type="button" onClick={() => setAttachments((prev) => prev.filter((x) => x.url !== a.url))} className="rounded p-1 text-ink-400 hover:bg-ink-700 hover:text-red-300" aria-label="Remover anexo"><X size={13} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {preview && (
              <div className="rounded-2xl border border-brand-500/20 bg-brand-500/[.05] p-3.5">
                <div className="flex items-center justify-between gap-2"><div className="text-[11px] font-semibold uppercase tracking-wider text-brand-300">Prévia da mensagem (exemplo com “João”)</div><button onClick={() => setPreview(null)} className="text-ink-400 hover:text-ink-100"><X size={14} /></button></div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-100">{preview}</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-ink-800 pt-4">
              <Button onClick={() => void create()} loading={saving} disabled={uploading || connectedCount === 0}><Send size={15} /> Criar e iniciar disparo</Button>
              <Button variant="outline" onClick={() => void previewMessage()} loading={previewing}><Eye size={15} /> Ver prévia da IA</Button>
            </div>
            {connectedCount === 0 && <Notice tone="warning">Nenhum WhatsApp conectado. Conecte um número em <Link to="/whatsapp" className="font-medium underline">WhatsApp</Link> para poder disparar.</Notice>}
          </div>
        </div>

        <div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-ink-100">Disparos</h2>
            <Button variant="ghost" size="icon" onClick={() => void load(true)} title="Atualizar" aria-label="Atualizar lista"><RefreshCw size={15} /></Button>
          </div>
          {loading ? <LoadingState label="Carregando disparos..." /> : error ? <ErrorState message={error} onRetry={() => void load()} /> : items.length === 0 ? (
            <div className="surface"><EmptyState icon={Megaphone} title="Nenhum disparo ainda" description="Crie o primeiro disparo ao lado. Os contatos entram no CRM e a IA continua a conversa com quem responder." /></div>
          ) : (
            <div className="space-y-3">
              {items.map((c) => {
                const st = STATUS[c.status] || STATUS.draft;
                const done = c.sent_count + c.failed_count;
                const pct = c.total ? Math.round((done / c.total) * 100) : 0;
                return (
                  <div key={c.id} className="surface p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-display text-sm font-semibold text-ink-100">{c.name}</div>
                        <div className="mt-0.5 text-[11px] text-ink-500">{c.instance_name || 'Número removido'} · {formatDateTime(c.created_at)}</div>
                      </div>
                      <Badge className={st.cls}>{c.status === 'running' && <Clock size={11} />}{st.label}</Badge>
                    </div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-800"><div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${pct}%` }} /></div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-400">
                      <span className="inline-flex items-center gap-1"><Users size={12} /> {c.total} clientes</span>
                      <span className="inline-flex items-center gap-1 text-brand-300"><CheckCircle2 size={12} /> {c.sent_count} enviados</span>
                      {c.failed_count > 0 && <span className="inline-flex items-center gap-1 text-red-300"><AlertCircle size={12} /> {c.failed_count} falhas</span>}
                      <span className="inline-flex items-center gap-1"><Clock size={12} /> {c.pending} pendentes</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-ink-800 pt-3">
                      <Button variant="secondary" size="sm" onClick={() => void openDetail(c)}><Eye size={13} /> Detalhes</Button>
                      {c.status === 'running' ? (
                        <Button variant="secondary" size="sm" onClick={() => void action(c, 'pause')} loading={busy === c.id + 'pause'}><Pause size={13} /> Pausar</Button>
                      ) : (c.status === 'paused' || c.status === 'failed') && c.pending > 0 ? (
                        <Button variant="secondary" size="sm" onClick={() => void action(c, 'start')} loading={busy === c.id + 'start'}><Play size={13} /> Retomar</Button>
                      ) : null}
                      {c.status !== 'running' && <Button variant="ghost" size="sm" className="text-red-300 hover:bg-red-500/10" onClick={() => void action(c, 'delete')} loading={busy === c.id + 'delete'}><Trash2 size={13} /> Excluir</Button>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title={detail?.campaign.name || 'Detalhes do disparo'} description="Acompanhe o envio cliente por cliente." size="lg">
        {detailLoading ? <LoadingState label="Carregando clientes..." /> : detail && (
          <div className="space-y-2">
            {detail.targets.length === 0 && <div className="text-xs text-ink-400">Nenhum cliente neste disparo.</div>}
            {detail.targets.map((t) => (
              <div key={t.id} className="rounded-xl border border-ink-700/60 bg-ink-900/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-ink-100">{t.name || 'Sem nome'} <span className="font-normal text-ink-400">· {formatPhone(t.phone)}</span></div>
                  <Badge className={t.status === 'sent' ? 'border-brand-500/20 bg-brand-500/10 text-brand-300' : t.status === 'failed' ? 'border-red-500/20 bg-red-500/10 text-red-300' : 'border-ink-600 bg-ink-800 text-ink-300'}>{t.status === 'sent' ? 'Enviado' : t.status === 'failed' ? 'Falhou' : 'Pendente'}</Badge>
                </div>
                {t.message && <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-black/20 px-2.5 py-2 text-[11px] leading-relaxed text-ink-300">{t.message}</p>}
                {t.error && <p className="mt-1.5 text-[11px] text-red-300">{t.error}</p>}
                {t.conversation_id && <Link to={`/conversations?id=${t.conversation_id}`} onClick={() => setDetail(null)} className="mt-1.5 inline-block text-[11px] font-medium text-brand-300 hover:text-brand-200">Abrir conversa</Link>}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
