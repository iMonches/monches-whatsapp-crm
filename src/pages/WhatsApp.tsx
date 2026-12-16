import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Link2, Plus, QrCode, RefreshCw, ShieldCheck, Smartphone, Trash2, Unplug, Wifi, WifiOff } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../components/toast';
import { Badge, Button, CopyField, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader, Select, Toggle } from '../components/ui';
import { cn, formatDateTime, formatPhone, WA_STATUS } from '../lib/format';

export default function WhatsAppPage() {
  const { me } = useAuth(); const toast = useToast(); const { subscribe } = useRealtime();
  const [items, setItems] = useState<any[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [newOpen, setNewOpen] = useState(false); const [provider, setProvider] = useState<'baileys' | 'cloud'>('baileys');
  const [form, setForm] = useState({ name: '', phone_number_id: '', access_token: '', app_secret: '', verify_token: '' });
  const [creating, setCreating] = useState(false); const [formError, setFormError] = useState('');
  const [qrId, setQrId] = useState<string | null>(null); const [busy, setBusy] = useState<Record<string, boolean>>({});
  const connectedToast = useRef<string | null>(null);

  const load = async () => {
    setError('');
    try { const d = await api<{ items: any[] }>('/api/whatsapp/instances'); setItems(d.items); }
    catch (e) { setError(errorMessage(e)); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [me?.active_org.id]);

  const upsert = (inst: any) => setItems((prev) => { const i = prev.findIndex((x) => x.id === inst.id); if (i === -1) return [...prev, inst]; const next = [...prev]; next[i] = { ...next[i], ...inst }; return next; });

  useEffect(() => {
    const offStatus = subscribe('whatsapp_status', (inst: any) => {
      if (!inst?.id) return;
      upsert(inst);
      if (inst.id === qrId && inst.status === 'connected') {
        if (connectedToast.current !== inst.id) { connectedToast.current = inst.id; toast.success(`${inst.name} conectado com sucesso!`); }
        setQrId(null);
      }
    });
    const offQr = subscribe('whatsapp_qr', (d: any) => {
      if (!d?.instance_id) return;
      setItems((prev) => prev.map((x) => x.id === d.instance_id ? { ...x, qr_code: d.qr_code, status: 'awaiting_qr' } : x));
    });
    const offRemoved = subscribe('whatsapp_removed', (d: any) => setItems((prev) => prev.filter((x) => x.id !== d.instance_id)));
    return () => { offStatus(); offQr(); offRemoved(); };
  }, [subscribe, qrId, toast]);

  const qrInst = useMemo(() => items.find((x) => x.id === qrId) || null, [items, qrId]);

  const runAction = async (id: string, fn: () => Promise<any>) => {
    setBusy((b) => ({ ...b, [id]: true }));
    try { await fn(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy((b) => ({ ...b, [id]: false })); }
  };

  const openNew = () => { setForm({ name: '', phone_number_id: '', access_token: '', app_secret: '', verify_token: '' }); setProvider('baileys'); setFormError(''); setNewOpen(true); };

  const create = async () => {
    setFormError('');
    if (!form.name.trim()) { setFormError('Dê um nome para identificar este número.'); return; }
    setCreating(true);
    try {
      if (provider === 'baileys') {
        const d = await api<{ instance: any }>('/api/whatsapp/instances', { method: 'POST', json: { name: form.name.trim(), provider: 'baileys' } });
        upsert(d.instance);
        setNewOpen(false); setQrId(d.instance.id); connectedToast.current = null;
        await api(`/api/whatsapp/instances/${d.instance.id}/connect`, { method: 'POST', json: {} }).catch((e) => toast.error(errorMessage(e)));
        void load();
        toast.info('Sessão iniciada. Aguardando o QR Code do WhatsApp.');
      } else {
        const d = await api<{ instance: any }>('/api/whatsapp/instances', { method: 'POST', json: { name: form.name.trim(), provider: 'cloud', phone_number_id: form.phone_number_id.trim(), access_token: form.access_token.trim(), app_secret: form.app_secret.trim(), verify_token: form.verify_token.trim() } });
        upsert(d.instance); setNewOpen(false); toast.success('API oficial validada e conectada.');
      }
    } catch (e) { setFormError(errorMessage(e)); }
    finally { setCreating(false); }
  };

  const connect = (inst: any) => runAction(inst.id, async () => {
    connectedToast.current = null; setQrId(inst.id);
    const d = await api<{ instance: any }>(`/api/whatsapp/instances/${inst.id}/connect`, { method: 'POST', json: {} });
    upsert(d.instance);
  });

  const disconnect = (inst: any) => {
    if (!window.confirm(`Desconectar "${inst.name}"? A sessão será encerrada neste servidor e será preciso ler um novo QR Code para reconectar.`)) return;
    void runAction(inst.id, async () => {
      const d = await api<{ instance: any }>(`/api/whatsapp/instances/${inst.id}/disconnect`, { method: 'POST', json: {} });
      upsert(d.instance); if (qrId === inst.id) setQrId(null); toast.success('Número desconectado.');
    });
  };

  const remove = (inst: any) => {
    if (!window.confirm(`Excluir o número "${inst.name}"? O histórico de conversas é preservado, mas novas mensagens não serão recebidas por ele.`)) return;
    void runAction(inst.id, async () => {
      await api(`/api/whatsapp/instances/${inst.id}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((x) => x.id !== inst.id)); if (qrId === inst.id) setQrId(null); toast.success('Número excluído.');
    });
  };

  const toggleAi = (inst: any, value: boolean) => runAction(inst.id, async () => {
    const d = await api<{ instance: any }>(`/api/whatsapp/instances/${inst.id}`, { method: 'PATCH', json: { ai_enabled: value } });
    upsert(d.instance); toast.success(value ? 'IA ativada para este número.' : 'IA pausada para este número. Mensagens ficarão para atendimento humano.');
  });

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Wifi} title="WhatsApp" subtitle="Conecte um ou mais números. A sessão fica no servidor, recebe mensagens em tempo real e reconecta sozinha quando possível." actions={<Button onClick={openNew}><Plus size={16} /> Conectar WhatsApp</Button>} />

      <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Notice tone="info"><b>Como funciona:</b> a conexão por QR Code usa um adaptador de sessão do WhatsApp Web (Baileys) executado no backend. O QR é gerado pelo próprio WhatsApp e só fica “Conectado” após a autenticação real. Reconexões e sessões persistem no servidor.</Notice>
        <Notice tone="warning"><b>Uso responsável:</b> para grandes volumes, múltiplos atendentes ou máxima estabilidade, prefira a API oficial do WhatsApp Business (opção “API oficial” ao conectar). O adaptador por QR é independente e pode sofrer bloqueios pelo WhatsApp.</Notice>
      </div>

      {loading ? <LoadingState label="Carregando números..." /> : error ? <ErrorState message={error} onRetry={() => void load()} /> : items.length === 0 ? (
        <div className="surface"><EmptyState icon={QrCode} title="Nenhum número conectado" description="Conecte seu primeiro WhatsApp para começar a receber conversas no Inbox, com IA e CRM funcionando juntos." action={<Button onClick={openNew}><Plus size={16} /> Conectar WhatsApp</Button>} /></div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {items.map((inst) => {
            const st = WA_STATUS[inst.status] || WA_STATUS.disconnected;
            const working = Boolean(busy[inst.id]);
            return (
              <div key={inst.id} className="surface flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border', inst.status === 'connected' ? 'border-brand-500/25 bg-brand-500/10 text-brand-300' : 'border-ink-700 bg-ink-800 text-ink-400')}>
                      {inst.provider === 'cloud' ? <ShieldCheck size={20} /> : inst.status === 'connected' ? <Smartphone size={20} /> : <QrCode size={20} />}
                    </div>
                    <div className="min-w-0"><h3 className="truncate font-display text-base font-semibold text-ink-50">{inst.name}</h3><div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-400"><span>{inst.provider === 'cloud' ? 'API oficial (Cloud)' : 'Sessão por QR Code'}</span>{inst.is_primary && <span>·</span>}</div></div>
                  </div>
                  <Badge className={st.cls}><span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} />{st.label}</Badge>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-ink-700/50 bg-ink-900/40 px-3 py-2.5"><div className="text-[10px] uppercase tracking-wider text-ink-500">Número</div><div className="mt-0.5 truncate font-medium text-ink-100">{inst.phone_number ? formatPhone(inst.phone_number) : '—'}</div></div>
                  <div className="rounded-xl border border-ink-700/50 bg-ink-900/40 px-3 py-2.5"><div className="text-[10px] uppercase tracking-wider text-ink-500">Conta</div><div className="mt-0.5 truncate font-medium text-ink-100">{inst.display_name || '—'}</div></div>
                </div>

                {inst.status === 'connected' && <div className="mt-3 text-[11px] text-ink-400">Conectado em {formatDateTime(inst.connected_at)}</div>}
                {inst.last_error && inst.status !== 'connected' && <div className="mt-3 flex items-start gap-1.5 rounded-xl border border-red-500/20 bg-red-500/[.06] px-3 py-2 text-[11px] leading-relaxed text-red-200"><AlertTriangle size={13} className="mt-0.5 shrink-0" /><span>{inst.last_error}</span></div>}
                {inst.status === 'awaiting_qr' && <button onClick={() => setQrId(inst.id)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/15"><QrCode size={14} /> Exibir QR Code para leitura</button>}

                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-ink-700/50 bg-ink-900/40 px-3 py-2.5">
                  <div><div className="text-xs font-medium text-ink-100">Atendimento automático com IA</div><div className="mt-0.5 text-[11px] text-ink-500">{inst.ai_enabled ? 'Novas conversas podem ser respondidas pela IA.' : 'Mensagens ficam para a equipe humana.'}</div></div>
                  <Toggle checked={Boolean(inst.ai_enabled)} onChange={(v) => void toggleAi(inst, v)} label="Ativar IA neste número" disabled={working} />
                </div>

                {inst.provider === 'cloud' && (
                  <div className="mt-3 rounded-xl border border-ink-700/50 bg-ink-900/40 p-3">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-ink-300"><Link2 size={13} /> URL de callback do webhook</div>
                    <CopyField value={`${window.location.origin}/api/webhooks/whatsapp/${inst.id}`} />
                    <p className="mt-2 text-[11px] leading-relaxed text-ink-500">No painel da Meta, assine o campo <b>messages</b> e use o mesmo Verify Token e App Secret informados aqui. O webhook valida a assinatura X-Hub-Signature-256.</p>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-800 pt-4">
                  {inst.provider === 'baileys' ? (
                    inst.status === 'connected' ? (
                      <Button variant="secondary" size="sm" loading={working} onClick={() => disconnect(inst)}><Unplug size={14} /> Desconectar</Button>
                    ) : inst.status === 'awaiting_qr' ? (
                      <>
                        <Button size="sm" onClick={() => setQrId(inst.id)}><QrCode size={14} /> Ler QR Code</Button>
                        <Button variant="secondary" size="sm" loading={working} onClick={() => connect(inst)}><RefreshCw size={14} /> Gerar novo QR</Button>
                      </>
                    ) : (
                      <Button size="sm" loading={working} onClick={() => connect(inst)}><Wifi size={14} /> {inst.status === 'connecting' || inst.status === 'reconnecting' ? 'Conectando...' : 'Conectar'}</Button>
                    )
                  ) : (
                    <Button variant="secondary" size="sm" loading={working} onClick={() => disconnect(inst)}><WifiOff size={14} /> Desativar canal</Button>
                  )}
                  <Button variant="ghost" size="sm" className="text-red-300 hover:bg-red-500/10 hover:text-red-200" loading={working} onClick={() => remove(inst)}><Trash2 size={14} /> Excluir</Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal novo número */}
      <Modal open={newOpen} onClose={() => { if (!creating) setNewOpen(false); }} title="Conectar WhatsApp" description="Escolha o método de conexão. Você poderá adicionar vários números depois." size="lg"
        footer={<><Button variant="secondary" onClick={() => setNewOpen(false)} disabled={creating}>Cancelar</Button><Button onClick={() => void create()} loading={creating}>{provider === 'baileys' ? 'Criar e gerar QR Code' : 'Validar e conectar'}</Button></>}>
        <div className="space-y-4">
          {formError && <Notice tone="danger">{formError}</Notice>}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => setProvider('baileys')} className={cn('rounded-2xl border p-4 text-left transition', provider === 'baileys' ? 'border-brand-500/50 bg-brand-500/[.07]' : 'border-ink-700 bg-ink-900/40 hover:border-ink-600')}>
              <div className="flex items-center gap-2 text-sm font-semibold text-ink-100"><QrCode size={17} className="text-brand-400" /> QR Code {provider === 'baileys' && <Check size={15} className="ml-auto text-brand-400" />}</div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">Leia o QR Code com o WhatsApp do número. Sessão hospedada no servidor, mensagens e mídias em tempo real.</p>
            </button>
            <button type="button" onClick={() => setProvider('cloud')} className={cn('rounded-2xl border p-4 text-left transition', provider === 'cloud' ? 'border-brand-500/50 bg-brand-500/[.07]' : 'border-ink-700 bg-ink-900/40 hover:border-ink-600')}>
              <div className="flex items-center gap-2 text-sm font-semibold text-ink-100"><ShieldCheck size={17} className="text-brand-400" /> API oficial {provider === 'cloud' && <Check size={15} className="ml-auto text-brand-400" />}</div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">WhatsApp Business Platform (Cloud API) da Meta, com webhook autenticado. Recomendado para produção e escala.</p>
            </button>
          </div>
          <Field label="Nome do número" hint="Ex.: Atendimento comercial, Suporte, Filial São Paulo."><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Atendimento comercial" autoFocus maxLength={60} /></Field>
          {provider === 'cloud' && (
            <div className="space-y-3 rounded-2xl border border-ink-700/60 bg-ink-900/40 p-4">
              <div className="text-xs font-semibold text-ink-200">Credenciais da Meta (validadas na Graph API antes de salvar)</div>
              <Field label="Phone Number ID"><Input value={form.phone_number_id} onChange={(e) => setForm((f) => ({ ...f, phone_number_id: e.target.value }))} placeholder="Ex.: 123456789012345" /></Field>
              <Field label="Token de acesso (permanente ou de sistema)"><Input type="password" value={form.access_token} onChange={(e) => setForm((f) => ({ ...f, access_token: e.target.value }))} placeholder="EAAG..." autoComplete="off" /></Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="App Secret" hint="Usado para validar a assinatura dos webhooks."><Input type="password" value={form.app_secret} onChange={(e) => setForm((f) => ({ ...f, app_secret: e.target.value }))} autoComplete="off" /></Field>
                <Field label="Verify Token" hint="Você define; use o mesmo no painel da Meta."><Input value={form.verify_token} onChange={(e) => setForm((f) => ({ ...f, verify_token: e.target.value }))} placeholder="Token secreto do webhook" autoComplete="off" /></Field>
              </div>
              <p className="text-[11px] leading-relaxed text-ink-500">As credenciais são criptografadas no banco (AES-256-GCM) e nunca retornam para o navegador. A URL de callback aparece no cartão do número após a criação.</p>
            </div>
          )}
        </div>
      </Modal>

      {/* Modal QR Code */}
      <Modal open={Boolean(qrId)} onClose={() => setQrId(null)} title={qrInst ? `Conectar ${qrInst.name}` : 'Conectar WhatsApp'} description="Abra o WhatsApp no celular do número que será conectado e leia o código abaixo." size="sm"
        footer={qrInst ? (
          <>
            {qrInst.provider === 'baileys' && qrInst.status !== 'connected' && <Button variant="secondary" onClick={() => void disconnect(qrInst)} loading={busy[qrInst.id]}>Desconectar</Button>}
            {qrInst.provider === 'baileys' && qrInst.status !== 'connected' && <Button onClick={() => void connect(qrInst)} loading={busy[qrInst.id]}><RefreshCw size={14} /> Gerar novo QR</Button>}
            {qrInst.status === 'connected' && <Button onClick={() => setQrId(null)}>Fechar</Button>}
          </>
        ) : undefined}>
        {qrInst ? (
          <div className="text-center">
            <div className="mb-4 flex justify-center"><Badge className={(WA_STATUS[qrInst.status] || WA_STATUS.connecting).cls}><span className={cn('h-1.5 w-1.5 rounded-full', (WA_STATUS[qrInst.status] || WA_STATUS.connecting).dot)} />{(WA_STATUS[qrInst.status] || WA_STATUS.connecting).label}</Badge></div>
            {qrInst.status === 'connected' ? (
              <div className="rounded-2xl border border-brand-500/25 bg-brand-500/[.07] px-4 py-8">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand-500/15 text-brand-300"><Check size={28} /></div>
                <div className="font-display text-lg font-bold text-ink-50">WhatsApp conectado</div>
                <p className="mt-1 text-xs text-ink-400">{qrInst.display_name || 'Conta autenticada'} · {qrInst.phone_number ? formatPhone(qrInst.phone_number) : ''}</p>
              </div>
            ) : qrInst.status === 'reconnecting' || qrInst.status === 'error' || qrInst.status === 'disconnected' ? (
              <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[.07] px-4 py-6 text-left">
                <div className="text-sm font-semibold text-amber-200">{qrInst.status === 'reconnecting' ? 'Reconectando automaticamente...' : 'Não foi possível manter a sessão'}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-300">{qrInst.last_error || 'Aguarde a reconexão ou gere um novo QR Code.'}</p>
              </div>
            ) : qrInst.qr_code ? (
              <>
                <div className="mx-auto w-fit rounded-2xl bg-white p-3 shadow-glow"><img src={qrInst.qr_code} alt="QR Code do WhatsApp" className="h-64 w-64 rounded-lg" /></div>
                <ol className="mx-auto mt-4 max-w-xs space-y-1.5 text-left text-xs leading-relaxed text-ink-400">
                  <li><b className="text-ink-200">1.</b> Abra o WhatsApp no celular.</li>
                  <li><b className="text-ink-200">2.</b> Toque em <b className="text-ink-200">Aparelhos conectados</b> → <b className="text-ink-200">Conectar um aparelho</b>.</li>
                  <li><b className="text-ink-200">3.</b> Aponte a câmera para este código. A tela muda sozinha ao conectar.</li>
                </ol>
                <p className="mt-3 text-[11px] text-ink-500">O código expira rápido. Se ele não for aceito, clique em “Gerar novo QR”.</p>
              </>
            ) : (
              <div className="flex flex-col items-center gap-3 py-10"><RefreshCw size={26} className="animate-spin text-brand-400" /><p className="text-xs text-ink-400">Gerando QR Code pelo WhatsApp...</p></div>
            )}
          </div>
        ) : <LoadingState />}
      </Modal>
    </div>
  );
}
