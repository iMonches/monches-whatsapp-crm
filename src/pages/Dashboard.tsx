import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ArrowUpRight, Bot, CheckCircle2, Clock3, Gauge, MessageCircle, MessagesSquare, RefreshCw, Sparkles, Timer, UserRoundCheck, Users, Wifi,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { Avatar, Badge, Button, EmptyState, ErrorState, LoadingState, Notice, PageHeader } from '../components/ui';
import { cn, CONV_STATUS, formatCurrency, formatDuration, formatListTime, formatNumber, relativeTime, WA_STATUS } from '../lib/format';

interface DashboardData {
  metrics: Record<string, number | null>;
  ai: { name: string; model: string | null; active: boolean; auto_reply_enabled: boolean; has_key: boolean };
  opportunities: { total: number; won: number; lost: number; open_value: number; won_value: number };
  series: { day: string; label: string; atendimentos: number; mensagens: number; ia: number; recebidas: number }[];
  recent: any[];
  whatsapp: any[];
}

function MetricCard({ icon: Icon, label, value, hint, tone = 'default' }: { icon: any; label: string; value: string | number; hint?: string; tone?: 'default' | 'brand' | 'amber' | 'sky' }) {
  const tones = {
    default: 'border-ink-700/60 bg-ink-850/80 text-ink-300',
    brand: 'border-brand-500/20 bg-brand-500/[.06] text-brand-300', amber: 'border-amber-500/20 bg-amber-500/[.06] text-amber-300', sky: 'border-sky-500/20 bg-sky-500/[.06] text-sky-300',
  };
  return (
    <div className="surface group p-4 transition hover:border-ink-600">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="truncate text-[11px] font-medium uppercase tracking-wider text-ink-400">{label}</div><div className="mt-1.5 font-display text-2xl font-bold tracking-tight text-ink-50">{value}</div></div>
        <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border', tones[tone])}><Icon size={17} /></div>
      </div>
      {hint && <div className="mt-2 text-[11px] leading-relaxed text-ink-500">{hint}</div>}
    </div>
  );
}

const tooltipStyle = { background: '#111615', border: '1px solid #2c3834', borderRadius: 12, fontSize: 12, color: '#e8eeeb' };

export default function Dashboard() {
  const { me, can } = useAuth(); const navigate = useNavigate(); const { subscribe } = useRealtime();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [refreshing, setRefreshing] = useState(false);
  const timer = useRef<any>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try { setData(await api<DashboardData>('/api/dashboard')); }
    catch (e) { if (!silent) setError(errorMessage(e)); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { void load(); }, [load, me?.active_org.id]);
  useEffect(() => {
    const schedule = () => { clearTimeout(timer.current); timer.current = setTimeout(() => { setRefreshing(true); void load(true); }, 1200); };
    const offs = [subscribe('conversation_update', schedule), subscribe('whatsapp_status', schedule), subscribe('pipeline_update', schedule), subscribe('ready', () => void load(true))];
    return () => { offs.forEach((o) => o()); clearTimeout(timer.current); };
  }, [subscribe, load]);

  if (loading && !data) return <LoadingState label="Carregando indicadores..." />;
  if (error && !data) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!data) return null;

  const m = data.metrics;
  const hasWhats = data.whatsapp.length > 0;
  const connectedCount = data.whatsapp.filter((w) => w.status === 'connected').length;
  const firstName = (me?.user.name || '').split(' ')[0];

  return (
    <div className="animate-fade-up">
      <PageHeader icon={MessagesSquare} title={`Olá, ${firstName}`} subtitle="Aqui está o pulso real do seu atendimento. Os números são calculados a partir do banco de dados da sua empresa." actions={
        <>
          <Button variant="secondary" size="sm" onClick={() => { setRefreshing(true); void load(true); }} loading={refreshing}><RefreshCw size={14} /> Atualizar</Button>
          <Button size="sm" onClick={() => navigate('/conversations')}><MessageCircle size={15} /> Abrir conversas</Button>
        </>
      } />

      {(!data.ai.has_key || !data.ai.active || !hasWhats || (m.pending_knowledge || 0) > 0) && (
        <div className="mb-5 grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {(!data.ai.has_key || !data.ai.active) && (
            <Notice tone="warning">
              <b>A IA ainda não está pronta para atender.</b> {!data.ai.has_key ? 'Configure a chave da NVIDIA.' : 'Ative o agente de IA.'} Sem isso, novas conversas ficam aguardando um atendente humano.{' '}
              {can('ai.manage') && <Link to="/ia" className="font-semibold underline">Configurar agora</Link>}
            </Notice>
          )}
          {!hasWhats && (
            <Notice tone="info">
              <b>Nenhum WhatsApp conectado.</b> Conecte um número por QR Code ou pela API oficial para receber e enviar mensagens.{' '}
              {can('whatsapp.manage') && <Link to="/whatsapp" className="font-semibold underline">Conectar WhatsApp</Link>}
            </Notice>
          )}
          {(m.pending_knowledge || 0) > 0 && (
            <Notice tone="warning">
              <b>{m.pending_knowledge} conhecimento(s) aguardam aprovação.</b> A IA só usa conteúdos aprovados nas respostas.{' '}
              {can('ai.manage') ? <Link to="/ia?tab=knowledge" className="font-semibold underline">Revisar conhecimento</Link> : <span>Peça a um administrador para revisar.</span>}
            </Notice>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <MetricCard icon={MessagesSquare} label="Total de conversas" value={formatNumber(m.total_conversations)} hint={`${formatNumber(m.closed_conversations)} finalizadas`} />
        <MetricCard icon={MessageCircle} label="Conversas abertas" value={formatNumber(m.open_conversations)} hint="Em atendimento agora" tone="brand" />
        <MetricCard icon={Clock3} label="Aguardando atendimento" value={formatNumber(m.waiting_conversations)} hint="Na fila humana" tone={(m.waiting_conversations || 0) > 0 ? 'amber' : 'default'} />
        <MetricCard icon={Bot} label="Atendidas pela IA" value={formatNumber(m.ai_handled)} hint="Com ao menos uma resposta da IA" tone="sky" />
        <MetricCard icon={UserRoundCheck} label="Transferidas para humanos" value={formatNumber(m.transferred)} hint="Entraram na fila ou com operador" />
        <MetricCard icon={Users} label="Total de clientes" value={formatNumber(m.total_clients)} hint="Contatos no CRM" />
        <MetricCard icon={Wifi} label="Operadores online" value={formatNumber(m.online_operators)} hint="Ativos nos últimos 5 minutos" tone="brand" />
        <MetricCard icon={Timer} label="Tempo médio de resposta" value={formatDuration(m.avg_response_seconds)} hint="Da entrada até a primeira resposta" />
        <MetricCard icon={Gauge} label="Resolução automática" value={`${m.auto_resolution_rate ?? 0}%`} hint={`${formatNumber(m.ai_resolved)} finalizadas pela IA`} tone="brand" />
        <MetricCard icon={CheckCircle2} label="Conversas finalizadas" value={formatNumber(m.closed_conversations)} hint="Base de cálculo da resolução automática" />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="surface p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between"><div><h2 className="font-display text-sm font-semibold text-ink-100">Atendimentos por período</h2><p className="mt-0.5 text-[11px] text-ink-500">Novas conversas e mensagens nos últimos 14 dias</p></div><Badge className="border border-brand-500/20 bg-brand-500/10 text-brand-300">14 dias</Badge></div>
          <div className="h-[250px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.series} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
                <defs><linearGradient id="gConv" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#34d380" stopOpacity={0.35} /><stop offset="100%" stopColor="#34d380" stopOpacity={0} /></linearGradient><linearGradient id="gMsg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#38bdf8" stopOpacity={0.22} /><stop offset="100%" stopColor="#38bdf8" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#222b28" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#6f807a', fontSize: 11 }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                <YAxis allowDecimals={false} tick={{ fill: '#6f807a', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: '#c7d2ce' }} />
                <Area type="monotone" dataKey="mensagens" name="Mensagens" stroke="#38bdf8" strokeWidth={2} fill="url(#gMsg)" />
                <Area type="monotone" dataKey="atendimentos" name="Novas conversas" stroke="#34d380" strokeWidth={2.2} fill="url(#gConv)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="surface p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between"><div><h2 className="font-display text-sm font-semibold text-ink-100">Volume de mensagens</h2><p className="mt-0.5 text-[11px] text-ink-500">Total de mensagens e respostas enviadas pela IA por dia</p></div><Badge className="border border-sky-500/20 bg-sky-500/10 text-sky-300">Mensagens</Badge></div>
          <div className="h-[250px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.series} margin={{ top: 6, right: 8, left: -22, bottom: 0 }} barGap={2}>
                <CartesianGrid strokeDasharray="3 3" stroke="#222b28" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#6f807a', fontSize: 11 }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                <YAxis allowDecimals={false} tick={{ fill: '#6f807a', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: '#c7d2ce' }} cursor={{ fill: 'rgba(255,255,255,.03)' }} />
                <Bar dataKey="mensagens" name="Total de mensagens" fill="#16b866" radius={[5, 5, 0, 0]} maxBarSize={22} />
                <Bar dataKey="ia" name="Enviadas pela IA" fill="#38bdf8" radius={[5, 5, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="surface p-4 sm:p-5 xl:col-span-2">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-sm font-semibold text-ink-100">Conversas recentes</h2><Link to="/conversations" className="flex items-center gap-1 text-xs font-medium text-brand-300 hover:text-brand-200">Ver todas <ArrowUpRight size={13} /></Link></div>
          {data.recent.length === 0 ? (
            <EmptyState icon={MessageCircle} title="Nenhuma conversa ainda" description={hasWhats ? 'Quando um cliente enviar uma mensagem para um número conectado, a conversa aparece aqui automaticamente.' : 'Conecte um número de WhatsApp para começar a receber conversas.'} action={can('whatsapp.manage') ? <Button size="sm" variant="secondary" onClick={() => navigate('/whatsapp')}><Wifi size={14} /> Ir para WhatsApp</Button> : undefined} />
          ) : (
            <div className="divide-y divide-ink-800/80">
              {data.recent.map((c) => {
                const st = CONV_STATUS[c.status] || CONV_STATUS.open;
                return (
                  <button key={c.id} onClick={() => navigate(`/conversations?id=${c.id}`)} className="flex w-full items-center gap-3 py-3 text-left transition hover:opacity-90">
                    <Avatar name={c.contact_name || c.contact_phone} src={c.contact_avatar} size="sm" />
                    <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="truncate text-sm font-medium text-ink-100">{c.contact_name || c.contact_phone}</span>{c.unread_count > 0 && <span className="rounded-full bg-brand-500 px-1.5 py-0.5 text-[10px] font-bold text-ink-950">{c.unread_count}</span>}</div><div className="truncate text-xs text-ink-400">{c.last_message_preview || 'Sem mensagens'}</div></div>
                    <div className="flex shrink-0 flex-col items-end gap-1"><span className="text-[10px] text-ink-500">{formatListTime(c.last_message_at)}</span><span className={cn('chip', st.cls)}>{st.label}</span></div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="surface p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-sm font-semibold text-ink-100">Agente de IA</h2><Bot size={16} className="text-brand-400" /></div>
            <div className="text-sm font-semibold text-ink-100">{data.ai.name}</div>
            <div className="mt-0.5 truncate text-xs text-ink-400">{data.ai.model || 'Modelo não configurado'}</div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge className={data.ai.has_key ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-amber-500/20 bg-amber-500/10 text-amber-300'}>{data.ai.has_key ? 'Chave configurada' : 'Sem chave NVIDIA'}</Badge>
              <Badge className={data.ai.active && data.ai.auto_reply_enabled ? 'border border-brand-500/20 bg-brand-500/10 text-brand-300' : 'border border-ink-600 bg-ink-700/60 text-ink-300'}>{data.ai.active && data.ai.auto_reply_enabled ? 'Atendimento automático ativo' : 'Atendimento automático pausado'}</Badge>
            </div>
            <div className="mt-4 rounded-xl border border-ink-700/60 bg-ink-900/50 p-3">
              <div className="flex items-center justify-between text-xs"><span className="text-ink-400">Oportunidades abertas</span><span className="font-semibold text-ink-100">{formatCurrency(data.opportunities.open_value)}</span></div>
              <div className="mt-1.5 flex items-center justify-between text-xs"><span className="text-ink-400">Ganhos</span><span className="font-semibold text-brand-300">{data.opportunities.won} · {formatCurrency(data.opportunities.won_value)}</span></div>
            </div>
            {can('ai.manage') && <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => navigate('/ia')}><Sparkles size={14} /> Abrir inteligência artificial</Button>}
          </div>

          <div className="surface p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-sm font-semibold text-ink-100">Canais WhatsApp</h2><span className="text-[11px] text-ink-500">{connectedCount}/{data.whatsapp.length} conectados</span></div>
            {data.whatsapp.length === 0 ? (
              <div className="text-xs leading-relaxed text-ink-400">Nenhum número cadastrado. {can('whatsapp.manage') && <Link to="/whatsapp" className="font-semibold text-brand-300 underline">Conectar agora</Link>}</div>
            ) : (
              <div className="space-y-2">
                {data.whatsapp.map((w) => {
                  const st = WA_STATUS[w.status] || WA_STATUS.disconnected;
                  return (
                    <div key={w.id} className="flex items-center justify-between gap-2 rounded-xl border border-ink-700/50 bg-ink-900/40 px-3 py-2.5">
                      <div className="min-w-0"><div className="truncate text-xs font-medium text-ink-100">{w.name}</div><div className="truncate text-[11px] text-ink-400">{w.display_name || w.phone_number || 'Sem sessão ativa'}</div></div>
                      <Badge className={st.cls}><span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} />{st.label}</Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
