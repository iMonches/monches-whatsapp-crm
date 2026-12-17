import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle, BookOpen, Bot, Check, CheckCircle2, Eye, EyeOff, FileText, Info, KeyRound, ListChecks, Pencil, Plus, RefreshCw, Save,
  ShieldCheck, SlidersHorizontal, Sparkles, ThumbsDown, ThumbsUp, Trash2, Upload, X, Zap,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useToast } from '../components/toast';
import { Badge, Button, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader, Select, Tabs, Textarea, Toggle } from '../components/ui';
import { cn, formatDateTime, KNOWLEDGE_STATUS } from '../lib/format';

interface Agent {
  id: string; name: string; provider: string; base_url: string; model: string; has_key: boolean; key_source: string | null; key_hint: string | null;
  temperature: number; max_tokens: number; system_prompt: string; is_active: boolean; auto_reply_enabled: boolean; handoff_keywords: string[];
}

export default function AIPage() {
  const toast = useToast(); const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab'); const tab = ['config', 'instructions', 'knowledge'].includes(tabParam || '') ? tabParam! : 'config';
  const setTab = (k: string) => { const next = new URLSearchParams(params); if (k === 'config') next.delete('tab'); else next.set('tab', k); setParams(next, { replace: true }); };

  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [saving, setSaving] = useState(false); const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [form, setForm] = useState({ name: '', base_url: '', model: '', api_key: '', temperature: '0.3', max_tokens: '700', system_prompt: '', is_active: true, auto_reply_enabled: true, handoff_keywords: '' });
  const [instructions, setInstructions] = useState<any[]>([]);
  const [knowledge, setKnowledge] = useState<any[]>([]); const [kCounts, setKCounts] = useState({ pending: 0, approved: 0, rejected: 0, total: 0 });
  const [kFilter, setKFilter] = useState('all'); const [kLoading, setKLoading] = useState(true); const [kError, setKError] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [kModal, setKModal] = useState<{ mode: 'new' | 'edit'; item?: any } | null>(null);
  const [kForm, setKForm] = useState({ title: '', category: '', tags: '', content: '', approve: false });
  const [kSaving, setKSaving] = useState(false); const [kFormError, setKFormError] = useState('');
  const [importOpen, setImportOpen] = useState(false); const [importFile, setImportFile] = useState<{ filename: string; text: string } | null>(null); const [importing, setImporting] = useState(false); const [importError, setImportError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [instrModal, setInstrModal] = useState<{ mode: 'new' | 'edit'; item?: any } | null>(null);
  const [instrForm, setInstrForm] = useState({ title: '', content: '', active: true }); const [instrSaving, setInstrSaving] = useState(false); const [instrError, setInstrError] = useState('');

  const fillForm = (a: Agent) => {
    setAgent(a);
    setForm({ name: a.name, base_url: a.base_url, model: a.model, api_key: '', temperature: String(a.temperature), max_tokens: String(a.max_tokens), system_prompt: a.system_prompt, is_active: a.is_active, auto_reply_enabled: a.auto_reply_enabled, handoff_keywords: (a.handoff_keywords || []).join(', ') });
  };
  const loadAgent = useCallback(async () => {
    try { const d = await api<{ agent: Agent }>('/api/ai/agent'); fillForm(d.agent); setError(''); }
    catch (e) { setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, []);
  const loadInstructions = useCallback(async () => { try { const d = await api<{ items: any[] }>('/api/ai/instructions'); setInstructions(d.items); } catch { /* mantém */ } }, []);
  const loadKnowledge = useCallback(async (silent = false) => {
    if (!silent) { setKLoading(true); setKError(''); }
    try {
      const query = kFilter === 'all' ? '' : `?status=${kFilter}`;
      const d = await api<{ items: any[]; counts: typeof kCounts }>(`/api/ai/knowledge${query}`);
      setKnowledge(d.items); setKCounts(d.counts); setKError('');
    } catch (e) { if (!silent) setKError(errorMessage(e)); }
    finally { setKLoading(false); }
  }, [kFilter]);
  useEffect(() => { void loadAgent(); void loadInstructions(); }, [loadAgent, loadInstructions]);
  useEffect(() => { void loadKnowledge(); }, [loadKnowledge]);

  const saveAgent = async () => {
    setSaving(true); setTestResult(null);
    try {
      const body: any = { name: form.name, base_url: form.base_url, model: form.model, temperature: Number(form.temperature), max_tokens: Number(form.max_tokens), system_prompt: form.system_prompt, is_active: form.is_active, auto_reply_enabled: form.auto_reply_enabled, handoff_keywords: form.handoff_keywords };
      if (form.api_key.trim()) body.api_key = form.api_key.trim();
      const d = await api<{ agent: Agent }>('/api/ai/agent', { method: 'PUT', json: body });
      fillForm(d.agent); toast.success('Configuração do agente salva. Vale para os próximos atendimentos.');
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setSaving(false); }
  };
  const clearKey = async () => {
    if (!window.confirm('Remover a chave da NVIDIA salva no banco? Se houver uma chave de ambiente, ela continuará valendo. Sem chave, a IA não responde.')) return;
    setSaving(true);
    try { const d = await api<{ agent: Agent }>('/api/ai/agent', { method: 'PUT', json: { clear_api_key: true } }); fillForm(d.agent); toast.success('Chave removida do banco.'); }
    catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
  };
  const testAgent = async () => {
    setTesting(true); setTestResult(null);
    try {
      const d = await api<{ ok: boolean; latency_ms: number; model: string; sample: string }>('/api/ai/agent/test', { method: 'POST', json: {} });
      setTestResult({ ok: true, message: `Conexão confirmada com ${d.model} em ${d.latency_ms} ms. Resposta de teste: “${d.sample}”` });
      toast.success('Comunicação real com a NVIDIA confirmada.');
    } catch (e) { setTestResult({ ok: false, message: errorMessage(e) }); toast.error(errorMessage(e)); }
    finally { setTesting(false); }
  };

  /* ------------------------------- Conhecimento ------------------------------- */
  const openNewK = () => { setKForm({ title: '', category: '', tags: '', content: '', approve: false }); setKFormError(''); setKModal({ mode: 'new' }); };
  const openEditK = (item: any) => { setKForm({ title: item.title, category: item.category || '', tags: (item.tags || []).join(', '), content: item.content, approve: false }); setKFormError(''); setKModal({ mode: 'edit', item }); };
  const saveK = async () => {
    setKFormError('');
    if (kForm.title.trim().length < 2 || kForm.content.trim().length < 2) { setKFormError('Informe título e conteúdo.'); return; }
    setKSaving(true);
    try {
      const tags = kForm.tags.split(',').map((t) => t.trim()).filter(Boolean);
      if (kModal?.mode === 'edit' && kModal.item) {
        await api(`/api/ai/knowledge/${kModal.item.id}`, { method: 'PATCH', json: { title: kForm.title.trim(), category: kForm.category.trim(), tags, content: kForm.content.trim() } });
        toast.success('Conhecimento atualizado.');
      } else {
        const d = await api<any>('/api/ai/knowledge', { method: 'POST', json: { title: kForm.title.trim(), category: kForm.category.trim(), tags, content: kForm.content.trim(), approve: kForm.approve } });
        toast.success(kForm.approve ? 'Conhecimento criado e aprovado.' : 'Conhecimento enviado para aprovação.');
        void d;
      }
      setKModal(null); await loadKnowledge(true);
    } catch (e) { setKFormError(errorMessage(e)); }
    finally { setKSaving(false); }
  };
  const approveK = async (item: any, decision: 'approve' | 'reject') => {
    let note = '';
    if (decision === 'reject') { const p = window.prompt('Motivo da rejeição (opcional):', ''); if (p === null) return; note = p; }
    try { await api(`/api/ai/knowledge/${item.id}/approval`, { method: 'POST', json: { decision, note } }); toast.success(decision === 'approve' ? 'Conhecimento aprovado e disponível para a IA.' : 'Conhecimento rejeitado. A IA não o utilizará.'); await loadKnowledge(true); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const deleteK = async (item: any) => {
    if (!window.confirm(`Excluir o conhecimento "${item.title}"? Esta ação não pode ser desfeita.`)) return;
    try { await api(`/api/ai/knowledge/${item.id}`, { method: 'DELETE' }); toast.success('Conhecimento excluído.'); await loadKnowledge(true); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const openImport = () => { setImportFile(null); setImportError(''); setImportOpen(true); if (fileRef.current) fileRef.current.value = ''; };
  const onImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (file.size > 800 * 1024) { setImportError('Arquivo muito grande. Limite de 800 KB para importação de texto.'); return; }
    const text = await file.text();
    if (!text.trim()) { setImportError('O arquivo está vazio.'); return; }
    setImportError(''); setImportFile({ filename: file.name, text });
  };
  const doImport = async () => {
    if (!importFile) { setImportError('Selecione um arquivo de texto.'); return; }
    setImporting(true); setImportError('');
    try {
      const d = await api<{ created: number; total_chunks: number }>('/api/ai/knowledge/import', { method: 'POST', json: { filename: importFile.filename, text: importFile.text } });
      toast.success(`${d.created} trecho(s) criados como conhecimento pendente. Revise e aprove para a IA usar.`);
      setImportOpen(false); setTab('knowledge'); setKFilter('pending'); await loadKnowledge(true);
    } catch (e) { setImportError(errorMessage(e)); }
    finally { setImporting(false); }
  };

  /* ------------------------------- Instruções ------------------------------- */
  const openNewInstr = () => { setInstrForm({ title: '', content: '', active: true }); setInstrError(''); setInstrModal({ mode: 'new' }); };
  const openEditInstr = (it: any) => { setInstrForm({ title: it.title, content: it.content, active: Boolean(it.active) }); setInstrError(''); setInstrModal({ mode: 'edit', item: it }); };
  const saveInstr = async () => {
    setInstrError('');
    if (instrForm.title.trim().length < 2 || instrForm.content.trim().length < 2) { setInstrError('Informe título e conteúdo da instrução.'); return; }
    setInstrSaving(true);
    try {
      if (instrModal?.mode === 'edit' && instrModal.item) await api(`/api/ai/instructions/${instrModal.item.id}`, { method: 'PATCH', json: instrForm });
      else await api('/api/ai/instructions', { method: 'POST', json: instrForm });
      toast.success('Instrução salva. Vale para os próximos atendimentos.'); setInstrModal(null); await loadInstructions();
    } catch (e) { setInstrError(errorMessage(e)); }
    finally { setInstrSaving(false); }
  };
  const toggleInstr = async (it: any) => {
    try { await api(`/api/ai/instructions/${it.id}`, { method: 'PATCH', json: { active: !it.active } }); await loadInstructions(); toast.success(it.active ? 'Instrução desativada.' : 'Instrução ativada.'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const deleteInstr = async (it: any) => {
    if (!window.confirm(`Excluir a instrução "${it.title}"?`)) return;
    try { await api(`/api/ai/instructions/${it.id}`, { method: 'DELETE' }); await loadInstructions(); toast.success('Instrução excluída.'); }
    catch (e) { toast.error(errorMessage(e)); }
  };

  const keyInputPlaceholder = agent?.has_key ? `Chave configurada (${agent.key_source === 'environment' ? 'variável de ambiente' : 'banco de dados'} ${agent.key_hint || ''}). Deixe em branco para manter.` : 'nvapi-... (ainda não configurada)';
  const tabs = useMemo(() => [
    { key: 'config', label: 'Agente NVIDIA', icon: Bot }, { key: 'instructions', label: 'Instruções de comportamento', icon: ListChecks, count: instructions.filter((i) => i.active).length },
    { key: 'knowledge', label: 'Base de conhecimento', icon: BookOpen, count: kCounts.total },
  ], [instructions, kCounts.total]);

  if (loading) return <LoadingState label="Carregando inteligência artificial..." />;
  if (error && !agent) return <ErrorState message={error} onRetry={() => { setLoading(true); void loadAgent(); }} />;

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Bot} title="Inteligência artificial" subtitle="Configure o agente NVIDIA, defina regras de comportamento e aprove o conhecimento que a IA pode usar. Ela nunca inventa preços, prazos ou condições fora da base aprovada." />
      <Tabs items={tabs} value={tab} onChange={setTab} className="mb-5 w-fit max-w-full" />

      {tab === 'config' && agent && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="surface p-4 sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-display text-base font-semibold text-ink-100">Configuração do agente</h2><p className="mt-0.5 text-xs text-ink-400">As credenciais ficam no servidor. A chave nunca é devolvida ao navegador.</p></div>
              <Badge className={agent.has_key ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-amber-500/20 bg-amber-500/10 text-amber-300'}><KeyRound size={12} />{agent.has_key ? `Chave configurada · ${agent.key_source === 'environment' ? 'ambiente' : 'banco'}` : 'Sem chave'}</Badge>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Nome do assistente"><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={80} /></Field>
              <Field label="Modelo NVIDIA" hint="Ex.: nvidia/nemotron-3.5-super-vl-120b-a12b. Use um modelo disponível na sua conta NVIDIA."><Input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} placeholder="nvidia/nemotron-3.5-super-vl-120b-a12b" /></Field>
              <Field label="URL base da API" hint="Endpoint compatível com OpenAI. Padrão: https://integrate.api.nvidia.com/v1" className="sm:col-span-2"><Input value={form.base_url} onChange={(e) => setForm((f) => ({ ...f, base_url: e.target.value }))} placeholder="https://integrate.api.nvidia.com/v1" /></Field>
              <Field label="Chave da API NVIDIA" hint="Criada em build.nvidia.com com permissão de inferência. Criptografada com AES-256-GCM ao salvar." className="sm:col-span-2">
                <div className="relative"><Input type={showKey ? 'text' : 'password'} value={form.api_key} onChange={(e) => setForm((f) => ({ ...f, api_key: e.target.value }))} placeholder={keyInputPlaceholder} autoComplete="off" className="pr-11" /><button type="button" onClick={() => setShowKey((s) => !s)} aria-label="Mostrar ou ocultar chave" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-ink-400 hover:text-ink-100">{showKey ? <EyeOff size={16} /> : <Eye size={16} />}</button></div>
                {agent.has_key && <button type="button" onClick={() => void clearKey()} className="mt-2 text-[11px] font-medium text-red-300 hover:text-red-200">Remover chave salva no banco</button>}
              </Field>
              <Field label="Temperatura" hint="0 = mais objetivo; 1 = mais criativo. Recomendado: 0.2 a 0.5."><Input type="number" min={0} max={2} step={0.1} value={form.temperature} onChange={(e) => setForm((f) => ({ ...f, temperature: e.target.value }))} /></Field>
              <Field label="Máximo de tokens por resposta" hint="Limita o tamanho da resposta (64 a 4096)."><Input type="number" min={64} max={4096} step={50} value={form.max_tokens} onChange={(e) => setForm((f) => ({ ...f, max_tokens: e.target.value }))} /></Field>
              <Field label="Instrução base do assistente" hint="Comportamento geral. Regras de segurança e uso exclusivo da base aprovada são sempre aplicadas pelo sistema." className="sm:col-span-2"><Textarea rows={4} value={form.system_prompt} onChange={(e) => setForm((f) => ({ ...f, system_prompt: e.target.value }))} maxLength={6000} /></Field>
              <Field label="Palavras que acionam transferência para humano" hint="Separe por vírgula. Se o cliente usar uma delas, a conversa vai direto para a fila humana." className="sm:col-span-2"><Input value={form.handoff_keywords} onChange={(e) => setForm((f) => ({ ...f, handoff_keywords: e.target.value }))} placeholder="atendente, humano, falar com alguém" /></Field>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3.5"><div><div className="text-sm font-medium text-ink-100">Agente ativo</div><div className="mt-0.5 text-[11px] text-ink-400">Desligado, a IA não inicia novos atendimentos.</div></div><Toggle checked={form.is_active} onChange={(v) => setForm((f) => ({ ...f, is_active: v }))} label="Agente ativo" /></div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3.5"><div><div className="text-sm font-medium text-ink-100">Respostas automáticas</div><div className="mt-0.5 text-[11px] text-ink-400">Humanos com a conversa assumida continuam bloqueando a IA.</div></div><Toggle checked={form.auto_reply_enabled} onChange={(v) => setForm((f) => ({ ...f, auto_reply_enabled: v }))} label="Respostas automáticas" /></div>
            </div>
            {testResult && <div className="mt-4"><Notice tone={testResult.ok ? 'success' : 'danger'}>{testResult.ok ? <CheckCircle2 size={14} className="mr-1 inline" /> : null}{testResult.message}</Notice></div>}
            <div className="mt-5 flex flex-wrap gap-2 border-t border-ink-800 pt-5">
              <Button onClick={() => void saveAgent()} loading={saving}><Save size={15} /> Salvar configuração</Button>
              <Button variant="secondary" onClick={() => setTestResult(null)} disabled={saving}><RefreshCw size={15} /> Limpar teste</Button>
              <span className="flex-1" />
              <Button variant="outline" onClick={() => void testAgent()} loading={testing}><Zap size={15} /> Testar conexão com a NVIDIA</Button>
            </div>
          </div>
          <div className="space-y-4">
            <div className="surface p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><ShieldCheck size={16} className="text-brand-400" /> Como a IA decide</h3>
              <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-ink-300">
                <li><b className="text-ink-100">1. Recupera conhecimento.</b> Busca os trechos aprovados mais relevantes para a mensagem do cliente (RAG lexical por título, categoria, tags e conteúdo).</li>
                <li><b className="text-ink-100">2. Monta o contexto.</b> Junta instruções ativas, horário de funcionamento, data/hora no fuso da empresa e histórico recente da conversa.</li>
                <li><b className="text-ink-100">3. Consulta a NVIDIA.</b> Envia tudo ao endpoint configurado com a chave do servidor e exige resposta estruturada.</li>
                <li><b className="text-ink-100">4. Decide.</b> Envia a resposta ou transfere para um humano quando falta informação, o cliente pede ou a IA sinaliza necessidade.</li>
              </ol>
              <Notice tone="info" className="mt-4">Sem chave válida, a IA não responde. A conversa fica aguardando um atendente e uma notificação de erro é criada. Nada é simulado.</Notice>
            </div>
            <div className="surface p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100"><SlidersHorizontal size={16} className="text-brand-400" /> Diagnóstico</h3>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2"><dt className="text-ink-400">Provedor</dt><dd className="font-medium text-ink-100">NVIDIA (compatível OpenAI)</dd></div>
                <div className="flex items-center justify-between gap-2"><dt className="text-ink-400">Modelo</dt><dd className="max-w-[190px] truncate font-medium text-ink-100">{agent.model}</dd></div>
                <div className="flex items-center justify-between gap-2"><dt className="text-ink-400">Credencial</dt><dd className={agent.has_key ? 'font-medium text-brand-300' : 'font-medium text-amber-300'}>{agent.has_key ? 'Configurada' : 'Ausente'}</dd></div>
                <div className="flex items-center justify-between gap-2"><dt className="text-ink-400">Conhecimento aprovado</dt><dd className="font-medium text-ink-100">{kCounts.approved} de {kCounts.total}</dd></div>
              </dl>
              {!agent.has_key && <Notice tone="warning" className="mt-3">Informe a chave da NVIDIA e clique em <b>Salvar configuração</b> antes de testar.</Notice>}
            </div>
          </div>
        </div>
      )}

      {tab === 'instructions' && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-xs leading-relaxed text-ink-400">Instruções ativas entram no contexto de todas as respostas da IA. Use para regras de estilo, postura e processo (ex.: “nunca informe desconto sem aprovação”). Elas não substituem a base de conhecimento.</p>
            <Button size="sm" onClick={openNewInstr}><Plus size={15} /> Nova instrução</Button>
          </div>
          {instructions.length === 0 ? <div className="surface"><EmptyState icon={ListChecks} title="Nenhuma instrução cadastrada" description="A IA já segue as regras padrão de segurança e o prompt base. Adicione instruções para orientar o jeito de atender da sua empresa." action={<Button size="sm" onClick={openNewInstr}><Plus size={15} /> Nova instrução</Button>} /></div> : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {instructions.map((it) => (
                <div key={it.id} className={cn('surface p-4 sm:p-5', !it.active && 'opacity-70')}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><h3 className="font-display text-sm font-semibold text-ink-100">{it.title}</h3><div className="mt-1 text-[11px] text-ink-500">Atualizada em {formatDateTime(it.updated_at)}</div></div>
                    <div className="flex shrink-0 items-center gap-2"><Badge className={it.active ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : ''}>{it.active ? 'Ativa' : 'Inativa'}</Badge><Toggle checked={Boolean(it.active)} onChange={() => void toggleInstr(it)} label="Ativar instrução" /></div>
                  </div>
                  <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-300">{it.content}</p>
                  <div className="mt-4 flex justify-end gap-2 border-t border-ink-800 pt-3"><Button variant="ghost" size="sm" onClick={() => openEditInstr(it)}><Pencil size={13} /> Editar</Button><Button variant="ghost" size="sm" className="text-red-300 hover:bg-red-500/10" onClick={() => void deleteInstr(it)}><Trash2 size={13} /> Excluir</Button></div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'knowledge' && (
        <div>
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="scrollbar-none flex gap-1.5 overflow-x-auto">
              {[{ k: 'all', l: 'Todos', n: kCounts.total }, { k: 'pending', l: 'Pendentes', n: kCounts.pending }, { k: 'approved', l: 'Aprovados', n: kCounts.approved }, { k: 'rejected', l: 'Rejeitados', n: kCounts.rejected }].map((x) => (
                <button key={x.k} onClick={() => setKFilter(x.k)} className={cn('chip shrink-0 border px-3 py-1.5', kFilter === x.k ? 'border-brand-500/30 bg-brand-500/10 text-brand-200' : 'border-ink-700 bg-ink-850/70 text-ink-300 hover:text-ink-100')}>{x.l}<span className="opacity-60">{x.n}</span></button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={openImport}><Upload size={14} /> Importar arquivo</Button><Button size="sm" onClick={openNewK}><Plus size={15} /> Novo conhecimento</Button></div>
          </div>
          <Notice tone="info" className="mb-4">A IA usa <b>somente conhecimentos aprovados</b>. Pendentes e rejeitados ficam guardados para revisão, mas não entram nas respostas. Novos conhecimentos criados no Treinamento da IA chegam aqui como pendentes.</Notice>
          {kLoading ? <LoadingState label="Carregando conhecimento..." /> : kError ? <ErrorState message={kError} onRetry={() => void loadKnowledge()} /> : knowledge.length === 0 ? (
            <div className="surface"><EmptyState icon={BookOpen} title={kFilter === 'all' ? 'Base de conhecimento vazia' : 'Nenhum conhecimento neste status'} description="Cadastre preços, produtos, horários, políticas e perguntas frequentes. Sem conhecimento aprovado, a IA evita inventar respostas e transfere para um humano." action={<Button size="sm" onClick={openNewK}><Plus size={15} /> Novo conhecimento</Button>} /></div>
          ) : (
            <div className="space-y-3">
              {knowledge.map((k) => {
                const st = KNOWLEDGE_STATUS[k.status] || KNOWLEDGE_STATUS.pending; const open = Boolean(expanded[k.id]);
                return (
                  <div key={k.id} className="surface p-4 sm:p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-sm font-semibold text-ink-100">{k.title}</h3><Badge className={st.cls}>{st.label}</Badge>{k.category && <Badge>{k.category}</Badge>}</div>
                        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-500"><span>Criado por {k.created_by_name || 'sistema'} em {formatDateTime(k.created_at)}</span>{k.approved_by_name && <span>Avaliado por {k.approved_by_name}</span>}{k.source && k.source !== 'manual' && <span>Fonte: {k.source}</span>}</div>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-1.5">
                        {k.status !== 'approved' && <Button size="sm" variant="success" onClick={() => void approveK(k, 'approve')}><ThumbsUp size={13} /> Aprovar</Button>}
                        {k.status !== 'rejected' && <Button size="sm" variant="secondary" onClick={() => void approveK(k, 'reject')}><ThumbsDown size={13} /> Rejeitar</Button>}
                        <Button size="icon" variant="ghost" title="Editar" aria-label="Editar conhecimento" onClick={() => openEditK(k)}><Pencil size={15} /></Button>
                        <Button size="icon" variant="ghost" title="Excluir" aria-label="Excluir conhecimento" className="text-red-300 hover:bg-red-500/10" onClick={() => void deleteK(k)}><Trash2 size={15} /></Button>
                      </div>
                    </div>
                    <div className={cn('mt-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-300', !open && 'line-clamp-2')}>{k.content}</div>
                    {k.content.length > 180 && <button onClick={() => setExpanded((e) => ({ ...e, [k.id]: !open }))} className="mt-1.5 text-[11px] font-medium text-brand-300 hover:text-brand-200">{open ? 'Mostrar menos' : 'Mostrar tudo'}</button>}
                    {k.tags?.length > 0 && <div className="mt-2.5 flex flex-wrap gap-1.5">{k.tags.map((t: string) => <span key={t} className="chip bg-ink-800 px-2 py-0.5 text-[10px] text-ink-400">#{t}</span>)}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal conhecimento */}
      <Modal open={Boolean(kModal)} onClose={() => { if (!kSaving) setKModal(null); }} title={kModal?.mode === 'edit' ? 'Editar conhecimento' : 'Novo conhecimento'} description="Escreva de forma objetiva, como um material que um atendente novo poderia consultar. Preços e condições devem ser explícitos." size="lg"
        footer={<><Button variant="secondary" onClick={() => setKModal(null)} disabled={kSaving}>Cancelar</Button><Button onClick={() => void saveK()} loading={kSaving}>{kModal?.mode === 'edit' ? 'Salvar alterações' : kForm.approve ? 'Criar e aprovar' : 'Enviar para aprovação'}</Button></>}>
        <div className="space-y-4">
          {kFormError && <Notice tone="danger">{kFormError}</Notice>}
          <Field label="Título / pergunta"><Input value={kForm.title} onChange={(e) => setKForm((f) => ({ ...f, title: e.target.value }))} placeholder="Ex.: Quanto custa o plano completo?" maxLength={180} /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Categoria (opcional)"><Input value={kForm.category} onChange={(e) => setKForm((f) => ({ ...f, category: e.target.value }))} placeholder="Ex.: Preços, Produtos, Horários" maxLength={80} /></Field>
            <Field label="Tags (opcional)" hint="Separe por vírgula para melhorar a busca."><Input value={kForm.tags} onChange={(e) => setKForm((f) => ({ ...f, tags: e.target.value }))} placeholder="plano completo, preço, mensalidade" /></Field>
          </div>
          <Field label="Conteúdo / resposta oficial" hint="A IA só pode afirmar o que estiver aqui ou nas instruções ativas."><Textarea rows={8} value={kForm.content} onChange={(e) => setKForm((f) => ({ ...f, content: e.target.value }))} placeholder="Descreva a informação correta, completa e sem ambiguidades..." maxLength={20000} /></Field>
          {kModal?.mode !== 'edit' && <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3 text-xs text-ink-300"><input type="checkbox" checked={kForm.approve} onChange={(e) => setKForm((f) => ({ ...f, approve: e.target.checked }))} className="mt-0.5 h-4 w-4 accent-brand-500" /><span><b className="text-ink-100">Aprovar imediatamente</b><span className="mt-0.5 block text-[11px] text-ink-400">Se desmarcado, o conteúdo fica pendente e não é usado pela IA até a aprovação.</span></span></label>}
        </div>
      </Modal>

      {/* Modal importar arquivo de texto */}
      <Modal open={importOpen} onClose={() => { if (!importing) setImportOpen(false); }} title="Importar arquivo de texto" description="O conteúdo é dividido em trechos e cada trecho vira um conhecimento pendente de aprovação." size="md"
        footer={<><Button variant="secondary" onClick={() => setImportOpen(false)} disabled={importing}>Cancelar</Button><Button onClick={() => void doImport()} loading={importing} disabled={!importFile}>Importar e enviar para aprovação</Button></>}>
        <div className="space-y-4">
          {importError && <Notice tone="danger">{importError}</Notice>}
          <Notice tone="info">Formatos de texto suportados: <b>.txt, .md, .csv, .json</b> (até 800 KB). PDFs e documentos do Word não são lidos diretamente; copie o texto para um arquivo .txt ou cadastre manualmente.</Notice>
          <input ref={fileRef} type="file" accept=".txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json" onChange={(e) => void onImportFile(e)} className="block w-full cursor-pointer rounded-xl border border-dashed border-ink-600 bg-ink-900/40 p-4 text-xs text-ink-300 file:mr-3 file:rounded-lg file:border-0 file:bg-ink-700 file:px-3 file:py-2 file:text-xs file:font-medium file:text-ink-100 hover:border-brand-500/40" />
          {importFile && <div className="rounded-xl border border-ink-700/60 bg-ink-900/40 p-3.5"><div className="flex items-center gap-2 text-xs font-medium text-ink-100"><FileText size={15} className="text-brand-400" /> {importFile.filename}</div><div className="mt-1.5 text-[11px] text-ink-400">{importFile.text.length.toLocaleString('pt-BR')} caracteres · prévia:</div><div className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-ink-950/60 p-2.5 text-[11px] leading-relaxed text-ink-400">{importFile.text.slice(0, 1200)}{importFile.text.length > 1200 ? '…' : ''}</div></div>}
        </div>
      </Modal>

      {/* Modal instrução */}
      <Modal open={Boolean(instrModal)} onClose={() => { if (!instrSaving) setInstrModal(null); }} title={instrModal?.mode === 'edit' ? 'Editar instrução' : 'Nova instrução de comportamento'} description="Entra no contexto da IA em todos os atendimentos, junto com a instrução base e a base de conhecimento aprovada." size="lg"
        footer={<><Button variant="secondary" onClick={() => setInstrModal(null)} disabled={instrSaving}>Cancelar</Button><Button onClick={() => void saveInstr()} loading={instrSaving}>Salvar instrução</Button></>}>
        <div className="space-y-4">
          {instrError && <Notice tone="danger">{instrError}</Notice>}
          <Field label="Título"><Input value={instrForm.title} onChange={(e) => setInstrForm((f) => ({ ...f, title: e.target.value }))} placeholder="Ex.: Como falar de descontos" maxLength={120} /></Field>
          <Field label="Instrução" hint="Seja direto e específico. Ex.: “Nunca ofereça desconto. Diga que um especialista pode avaliar condições especiais e transfira.”"><Textarea rows={6} value={instrForm.content} onChange={(e) => setInstrForm((f) => ({ ...f, content: e.target.value }))} placeholder="Descreva a regra de comportamento..." maxLength={4000} /></Field>
          <div className="flex items-center justify-between rounded-xl border border-ink-700/60 bg-ink-900/40 p-3.5"><div><div className="text-sm font-medium text-ink-100">Instrução ativa</div><div className="mt-0.5 text-[11px] text-ink-400">Inativas ficam guardadas, mas não são enviadas à IA.</div></div><Toggle checked={instrForm.active} onChange={(v) => setInstrForm((f) => ({ ...f, active: v }))} label="Instrução ativa" /></div>
        </div>
      </Modal>
    </div>
  );
}
