import { useCallback, useEffect, useMemo, useState } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Banknote, BarChart3, Bot, CheckCircle2, Clock, Filter, MessageCircle, RefreshCw, Send, Target, TrendingUp, UserCheck, Users, XCircle,
} from 'lucide-react';
import { api, errorMessage, qs } from '../lib/api';
import { Button, EmptyState, ErrorState, Field, LoadingState, PageHeader, Select } from '../components/ui';
import { cn, formatCurrency, formatDuration, formatNumber, todayISO } from '../lib/format';

const tooltipStyle = { background: '#111615', border: '1px solid #2c3834', borderRadius: 12, fontSize: 12, color: '#e8eeeb' };

function Kpi({ icon: Icon, label, value, hint, tone = 'default' }: { icon: any; label: string; value: string | number; hint?: string; tone?: 'default' | 'brand' | 'sky' | 'amber' | 'red' }) {
  const tones = { default: 'border-ink-700/60 bg-ink-850/80 text-ink-300', brand: 'border-brand-500/20 bg-brand-500/[.06] text-brand-300', sky: 'border-sky-500/20 bg-sky-500/[.06] text-sky-300', amber: 'border-amber-500/20 bg-amber-500/[.06] text-amber-300', red: 'border-red-500/20 bg-red-500/[.06] text-red-300' };
  return (
    <div className="surface p-4">
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate text-[11px] font-medium uppercase tracking-wider text-ink-400">{label}</div><div className="mt-1.5 font-display text-2xl font-bold tracking-tight text-ink-50">{value}</div></div><div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border', tones[tone])}><Icon size={17} /></div></div>
      {hint && <div className="mt-2 text-[11px] leading-relaxed text-ink-500">{hint}</div>}
    </div>
  );
}

export default function ReportsPage() {
  const [pending, setPending] = useState({ from: todayISO(-29), to: todayISO(0), user_id: '', instance_id: '', category_id: '' });
  const [applied, setApplied] = useState(pending);
  const [data, setData] = useState<any>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (filters: typeof pending, silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try { const d = await api(`/api/reports${qs(filters)}`); setData(d); }
    catch (e) { if (!silent) setError(errorMessage(e)); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { setApplied(pending); void load(pending); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [load]);
  const apply = () => { if (pending.from > pending.to) { setError('A data inicial deve ser anterior à data final.'); return; } setApplied({ ...pending }); void load(pending); };
  const reset = () => { const f = { from: todayISO(-29), to: todayISO(0), user_id: '', instance_id: '', category_id: '' }; setPending(f); setApplied(f); void load(f); };
  const hasActiveFilters = Boolean(pending.user_id || pending.instance_id || pending.category_id || pending.from !== todayISO(-29) || pending.to !== todayISO(0));
  const dirty = JSON.stringify(pending) !== JSON.stringify(applied);
  const t = data?.totals || {};
  const maxCategory = useMemo(() => Math.max(1, ...(data?.by_category || []).map((x: any) => x.n)), [data]);
  const maxInstance = useMemo(() => Math.max(1, ...(data?.by_instance || []).map((x: any) => x.n)), [data]);

  return (
    <div className="animate-fade-up">
      <PageHeader icon={BarChart3} title="Relatórios" subtitle="Indicadores reais calculados no banco de dados da sua empresa. Filtre por período, operador, número de WhatsApp e categoria." actions={<Button variant="secondary" size="sm" onClick={() => { setRefreshing(true); void load(applied, true); }} loading={refreshing}><RefreshCw size={14} /> Atualizar</Button>} />

      <div className="surface mb-5 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Data inicial"><input type="date" value={pending.from} max={todayISO(0)} onChange={(e) => setPending((f) => ({ ...f, from: e.target.value }))} className="field py-2 text-xs" /></Field>
          <Field label="Data final"><input type="date" value={pending.to} max={todayISO(0)} onChange={(e) => setPending((f) => ({ ...f, to: e.target.value }))} className="field py-2 text-xs" /></Field>
          <Field label="Operador"><Select value={pending.user_id} onChange={(e) => setPending((f) => ({ ...f, user_id: e.target.value }))} className="py-2 text-xs"><option value="">Todos os operadores</option>{(data?.filters?.operators || []).map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
          <Field label="Número de WhatsApp"><Select value={pending.instance_id} onChange={(e) => setPending((f) => ({ ...f, instance_id: e.target.value }))} className="py-2 text-xs"><option value="">Todos os números</option>{(data?.filters?.instances || []).map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
          <Field label="Categoria"><Select value={pending.category_id} onChange={(e) => setPending((f) => ({ ...f, category_id: e.target.value }))} className="py-2 text-xs"><option value="">Todas as categorias</option>{(data?.filters?.categories || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        </div>
        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-ink-800 pt-3.5">
          <Button size="sm" onClick={apply} loading={loading && !data}><Filter size={14} /> Aplicar filtros</Button>
          {hasActiveFilters && <Button size="sm" variant="ghost" onClick={reset}>Limpar filtros</Button>}
          <span className="ml-auto text-[11px] text-ink-500">{dirty ? 'Há alterações não aplicadas.' : data?.period ? `Exibindo ${data.period.from.split('-').reverse().join('/')} a ${data.period.to.split('-').reverse().join('/')}` : ''}</span>
        </div>
      </div>

      {loading && !data ? <LoadingState label="Calculando relatórios..." /> : error && !data ? <ErrorState message={error} onRetry={() => void load(pending)} /> : data ? (
        <>
          {error && <div className="mb-4 rounded-xl border border-red-500/25 bg-red-500/[.08] px-4 py-3 text-xs text-red-200">{error}</div>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
            <Kpi icon={MessageCircle} label="Conversas" value={formatNumber(t.conversations)} hint="Iniciadas no período filtrado" tone="brand" />
            <Kpi icon={Users} label="Novos contatos" value={formatNumber(t.new_contacts)} hint="Cadastrados no período" />
            <Kpi icon={CheckCircle2} label="Atendimentos finalizados" value={formatNumber(t.closed)} hint="Conversas encerradas no período" />
            <Kpi icon={Bot} label="Resolvidos pela IA" value={formatNumber(t.ai_resolved)} hint="Finalizadas sem operador humano" tone="sky" />
            <Kpi icon={TrendingUp} label="Resolução automática" value={`${t.auto_resolution_rate ?? 0}%`} hint="Resolvidos pela IA ÷ finalizados" tone="brand" />
            <Kpi icon={UserCheck} label="Transferências a humanos" value={formatNumber(t.transferred)} hint="Conversas que passaram por operador/fila" tone="amber" />
            <Kpi icon={Clock} label="Tempo médio de resposta" value={formatDuration(t.avg_response_seconds)} hint="Da abertura até a 1ª resposta" />
            <Kpi icon={MessageCircle} label="Mensagens recebidas" value={formatNumber(t.messages_in)} hint="Recebidas dos clientes" />
            <Kpi icon={Send} label="Mensagens enviadas" value={formatNumber(t.messages_out)} hint={`${formatNumber(t.ai_messages)} enviadas pela IA`} />
            <Kpi icon={Target} label="Oportunidades ganhas" value={formatNumber(t.won)} hint={`${formatNumber(t.opportunities_total)} oportunidade(s) no período`} tone="brand" />
            <Kpi icon={XCircle} label="Oportunidades perdidas" value={formatNumber(t.lost)} hint="Marcadas como perdidas" tone="red" />
            <Kpi icon={Banknote} label="Taxa de conversão" value={`${t.conversion_rate ?? 0}%`} hint={`${formatCurrency(t.won_value)} ganhos · ${formatCurrency(t.open_value)} em aberto`} tone="brand" />
          </div>

          <div className="surface mt-5 p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-display text-sm font-semibold text-ink-100">Desempenho por período</h2><p className="mt-0.5 text-[11px] text-ink-500">Conversas iniciadas e volume de mensagens por dia</p></div><div className="flex items-center gap-3 text-[11px] text-ink-400"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-400" /> Conversas</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-sky-400" /> Mensagens</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-400" /> IA</span></div></div>
            <div className="h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.series} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <defs><linearGradient id="repMsg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#38bdf8" stopOpacity={0.28} /><stop offset="100%" stopColor="#38bdf8" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#222b28" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#6f807a', fontSize: 11 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fill: '#6f807a', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: '#c7d2ce' }} />
                  <Area type="monotone" dataKey="mensagens" name="Mensagens" stroke="#38bdf8" strokeWidth={2} fill="url(#repMsg)" />
                  <Bar dataKey="conversas" name="Conversas" fill="#16b866" radius={[5, 5, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="ia" name="Msgs da IA" fill="#f59e0b" radius={[5, 5, 0, 0]} maxBarSize={26} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,.75fr)]">
            <div className="surface overflow-hidden">
              <div className="border-b border-ink-800 px-4 py-3.5"><h2 className="font-display text-sm font-semibold text-ink-100">Conversas por operador</h2><p className="mt-0.5 text-[11px] text-ink-500">Conversas atribuídas no período, finalizações e mensagens manuais enviadas.</p></div>
              {data.by_operator.length === 0 ? <EmptyState icon={Users} title="Nenhum operador ativo" /> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-ink-800 bg-ink-900/40 text-[10px] uppercase tracking-wider text-ink-500"><tr><th className="px-4 py-2.5 font-semibold">Operador</th><th className="px-4 py-2.5 font-semibold">Perfil</th><th className="px-4 py-2.5 text-right font-semibold">Conversas</th><th className="px-4 py-2.5 text-right font-semibold">Finalizadas</th><th className="px-4 py-2.5 text-right font-semibold">Msgs enviadas</th></tr></thead>
                    <tbody className="divide-y divide-ink-800/70">
                      {data.by_operator.map((o: any) => (
                        <tr key={o.id} className="table-row-hover"><td className="px-4 py-3 font-medium text-ink-100">{o.name}</td><td className="px-4 py-3 text-ink-400">{{ owner: 'Administrador principal', admin: 'Administrador', supervisor: 'Supervisor', operator: 'Operador' }[o.role as string] || o.role}</td><td className="px-4 py-3 text-right tabular-nums text-ink-100">{formatNumber(o.conversations)}</td><td className="px-4 py-3 text-right tabular-nums text-ink-200">{formatNumber(o.closed)}</td><td className="px-4 py-3 text-right tabular-nums text-brand-300">{formatNumber(o.messages_sent)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="surface p-4 sm:p-5">
                <h2 className="font-display text-sm font-semibold text-ink-100">Conversas por categoria</h2>
                {data.by_category.length === 0 ? <p className="mt-3 text-xs text-ink-500">Nenhuma conversa no período filtrado.</p> : (
                  <div className="mt-3.5 space-y-2.5">{data.by_category.map((c: any) => (
                    <div key={c.name}><div className="mb-1 flex items-center justify-between gap-2 text-xs"><span className="truncate text-ink-200">{c.name}</span><span className="shrink-0 font-semibold tabular-nums text-ink-100">{formatNumber(c.n)}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-ink-800"><div className="h-full rounded-full bg-brand-400/80" style={{ width: `${Math.max(4, (c.n / maxCategory) * 100)}%` }} /></div></div>
                  ))}</div>
                )}
              </div>
              <div className="surface p-4 sm:p-5">
                <h2 className="font-display text-sm font-semibold text-ink-100">Conversas por número de WhatsApp</h2>
                {data.by_instance.length === 0 ? <p className="mt-3 text-xs text-ink-500">Nenhuma conversa no período filtrado.</p> : (
                  <div className="mt-3.5 space-y-2.5">{data.by_instance.map((c: any) => (
                    <div key={c.name}><div className="mb-1 flex items-center justify-between gap-2 text-xs"><span className="truncate text-ink-200">{c.name}</span><span className="shrink-0 font-semibold tabular-nums text-ink-100">{formatNumber(c.n)}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-ink-800"><div className="h-full rounded-full bg-sky-400/80" style={{ width: `${Math.max(4, (c.n / maxInstance) * 100)}%` }} /></div></div>
                  ))}</div>
                )}
              </div>
              <div className="surface-2 p-3.5 text-[11px] leading-relaxed text-ink-400"><b className="text-ink-200">Observação:</b> “Resolvidos pela IA” considera conversas finalizadas enquanto ainda estavam em modo IA. Se um operador assumir e finalizar, conta como resolução humana. Filtros de número e categoria também limitam as oportunidades consideradas.</div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
