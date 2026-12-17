import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3, Bell, Bot, Building2, CheckCheck, ChevronDown, GraduationCap, LayoutDashboard, LogOut, Megaphone, Menu, MessageSquareText,
  Settings, Tags, UserCog, Users, Wifi, WifiOff, Workflow, X, type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from './toast';
import { api, errorMessage } from '../lib/api';
import { Avatar, Badge, Spinner } from './ui';
import { cn, relativeTime, ROLE_LABELS } from '../lib/format';

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="brand-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-[0_8px_20px_-8px_rgba(52,211,128,.6)]">
        <svg viewBox="0 0 64 64" className="h-6 w-6" fill="none" stroke="#06130d" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"><path d="M14 46V19l11 13 7-9 7 9 11-13v27" /></svg>
      </div>
      {!compact && (
        <div className="leading-tight">
          <div className="font-display text-[17px] font-extrabold tracking-tight text-ink-50">Monches</div>
          <div className="text-[10px] font-medium uppercase tracking-[0.18em] text-brand-400/90">WhatsApp CRM</div>
        </div>
      )}
    </div>
  );
}

interface NavItem { to: string; label: string; icon: LucideIcon; perm?: string; platform?: boolean; }
const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  { title: 'Operação', items: [
    { to: '/', label: 'Visão geral', icon: LayoutDashboard, perm: 'conversations.view' },
    { to: '/whatsapp', label: 'WhatsApp', icon: Wifi, perm: 'whatsapp.manage' },
    { to: '/conversations', label: 'Conversas', icon: MessageSquareText, perm: 'conversations.view' },
    { to: '/disparos', label: 'Disparos', icon: Megaphone, perm: 'conversations.reply' },
  ] },
  { title: 'Inteligência', items: [
    { to: '/ia', label: 'Inteligência artificial', icon: Bot, perm: 'ai.manage' },
    { to: '/treinamento', label: 'Treinamento da IA', icon: GraduationCap, perm: 'ai.train' },
  ] },
  { title: 'CRM', items: [
    { to: '/contatos', label: 'Contatos', icon: Users, perm: 'contacts.view' },
    { to: '/categorias', label: 'Categorias', icon: Tags, perm: 'categories.manage' },
  ] },
  { title: 'Gestão', items: [
    { to: '/operadores', label: 'Operadores', icon: UserCog, perm: 'operators.manage' },
    { to: '/automacoes', label: 'Automações', icon: Workflow, perm: 'automations.manage' },
    { to: '/relatorios', label: 'Relatórios', icon: BarChart3, perm: 'reports.view' },
    { to: '/configuracoes', label: 'Configurações', icon: Settings, perm: 'settings.manage' },
  ] },
  { title: 'Plataforma', items: [
    { to: '/empresas', label: 'Empresas', icon: Building2, platform: true },
  ] },
];

function titleFor(pathname: string): string {
  for (const g of NAV_GROUPS) for (const it of g.items) {
    if (it.to === '/' ? pathname === '/' : pathname.startsWith(it.to)) return it.label;
  }
  return 'Monches WhatsApp CRM';
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { me, can, isPlatformAdmin, logout, switchOrg, refresh } = useAuth();
  const navigate = useNavigate(); const toast = useToast();
  if (!me) return null;
  const orgs = me.user.organizations;
  const switchTo = async (orgId: string) => {
    if (orgId === me.active_org.id) return;
    try { await switchOrg(orgId); toast.success('Empresa alterada.'); onNavigate?.(); window.location.assign('/'); }
    catch (e) { toast.error(errorMessage(e)); void refresh(); }
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center px-5"><Logo /></div>
      <div className="scrollbar-none flex-1 overflow-y-auto px-3 pb-4">
        {NAV_GROUPS.map((group) => {
          const canManageOrgs = isPlatformAdmin || me.active_org.role === 'owner';
          const items = group.items.filter((it) => it.platform ? canManageOrgs : (!it.perm || can(it.perm)));
          if (!items.length) return null;
          return (
            <div key={group.title} className="mb-4">
              <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-500">{group.title}</div>
              <nav className="space-y-0.5">
                {items.map((it) => (
                  <NavLink key={it.to} to={it.to} end={it.to === '/'} onClick={onNavigate}
                    className={({ isActive }) => cn('nav-link', isActive && 'nav-link-active')}>
                    <it.icon size={17} strokeWidth={2} /><span>{it.label}</span>
                  </NavLink>
                ))}
              </nav>
            </div>
          );
        })}
      </div>
      <div className="border-t border-ink-800 p-3">
        {orgs.length > 1 ? (
          <div className="mb-3">
            <label className="mb-1 block px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-500">Empresa ativa</label>
            <div className="relative">
              <select value={me.active_org.id} onChange={(e) => void switchTo(e.target.value)} className="field appearance-none py-2 pr-8 text-xs font-medium">
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              <ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-400" />
            </div>
          </div>
        ) : (
          <div className="mb-3 flex items-center gap-2 px-2 py-1.5">
            <Building2 size={14} className="text-ink-400" /><span className="truncate text-xs text-ink-300">{me.active_org.name}</span>
            {me.active_org.status !== 'active' && <Badge className="border border-amber-500/20 bg-amber-500/10 text-amber-300">Suspensa</Badge>}
          </div>
        )}
        <div className="flex items-center gap-2.5 rounded-xl border border-ink-700/60 bg-ink-800/60 p-2.5">
          <Avatar name={me.user.name} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-ink-100">{me.user.name}</div>
            <div className="truncate text-[10px] text-ink-400">{ROLE_LABELS[me.active_org.role] || me.role}</div>
          </div>
          <button onClick={async () => { await logout(); navigate('/login'); }} title="Sair" aria-label="Sair" className="rounded-lg p-2 text-ink-400 transition hover:bg-ink-700 hover:text-red-300"><LogOut size={16} /></button>
        </div>
      </div>
    </div>
  );
}

export default function Layout() {
  const { me } = useAuth();
  const { subscribe, connected } = useRealtime();
  const location = useLocation(); const navigate = useNavigate(); const toast = useToast();
  const [drawer, setDrawer] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const loadNotifications = async (openList = false) => {
    if (openList) setNotifLoading(true);
    try {
      const data = await api<{ items: any[]; unread: number }>('/api/notifications');
      setNotifs(data.items); setUnread(data.unread);
    } catch { /* silencioso: indicador volta na próxima atualização */ }
    finally { if (openList) setNotifLoading(false); }
  };

  useEffect(() => { void loadNotifications(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [me?.active_org.id]);
  useEffect(() => { setDrawer(false); setNotifOpen(false); }, [location.pathname]);

  useEffect(() => {
    const offReady = subscribe('ready', () => void loadNotifications());
    const off = subscribe('notification', (n: any) => {
      if (!n) return;
      if (n.user_id && n.user_id !== me?.user.id) return;
      void loadNotifications();
      toast.info(n.title + (n.body ? ` — ${n.body}` : ''));
      // Notificação do navegador (celular/computador) quando a permissão foi concedida na aba Notificações.
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const opts: NotificationOptions = { body: n.body || '', icon: '/icon.svg', badge: '/icon.svg', tag: `monches-${n.id}`, data: { link: n.link || '/' } };
        try {
          if (navigator.serviceWorker?.ready) navigator.serviceWorker.ready.then((reg) => reg.showNotification(n.title, opts)).catch(() => { try { new Notification(n.title, opts); } catch { /* ignora */ } });
          else new Notification(n.title, opts);
        } catch { /* alguns navegadores bloqueiam notificações fora de gesto do usuário */ }
      }
    });
    return () => { off(); offReady(); };
  }, [subscribe, me?.user.id, toast]);

  useEffect(() => {
    if (!notifOpen) return;
    const onDown = (e: MouseEvent) => { if (bellRef.current && !bellRef.current.contains(e.target as Node)) setNotifOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [notifOpen]);

  const title = useMemo(() => titleFor(location.pathname), [location.pathname]);
  const isInbox = location.pathname.startsWith('/conversations');

  if (!me) return null;

  return (
    <div className="min-h-dvh">
      {/* Sidebar desktop */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[252px] border-r border-ink-800/80 bg-ink-900/75 backdrop-blur-xl lg:block">
        <SidebarContent />
      </aside>

      {/* Drawer mobile */}
      {drawer && (
        <div className="fixed inset-0 z-[100] lg:hidden">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade-in" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] border-r border-ink-700 bg-ink-900 shadow-2xl animate-fade-in">
            <button onClick={() => setDrawer(false)} aria-label="Fechar menu" className="absolute right-3 top-5 z-10 rounded-lg p-1.5 text-ink-400 hover:bg-ink-700 hover:text-ink-100"><X size={18} /></button>
            <SidebarContent onNavigate={() => setDrawer(false)} />
          </aside>
        </div>
      )}

      {/* Topbar */}
      <header className="fixed left-0 right-0 top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-ink-800/80 bg-ink-950/85 px-3 backdrop-blur-xl md:h-16 md:px-5 lg:left-[252px]">
        <div className="flex min-w-0 items-center gap-2.5">
          <button onClick={() => setDrawer(true)} aria-label="Abrir menu" className="rounded-xl p-2 text-ink-300 transition hover:bg-ink-800 hover:text-ink-100 lg:hidden"><Menu size={20} /></button>
          <div className="flex items-center gap-2 lg:hidden"><Logo compact /><span className="font-display text-sm font-bold text-ink-100">Monches</span></div>
          <h1 className="hidden truncate font-display text-base font-semibold text-ink-100 lg:block">{title}</h1>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2.5">
          <div className={cn('hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:flex', connected ? 'border-brand-500/20 bg-brand-500/[.07] text-brand-300' : 'border-amber-500/20 bg-amber-500/[.07] text-amber-300')} title={connected ? 'Atualizações em tempo real ativas' : 'Reconectando atualizações em tempo real'}>
            {connected ? <Wifi size={12} /> : <WifiOff size={12} />}<span>{connected ? 'Tempo real' : 'Reconectando'}</span>
          </div>
          <div className="relative" ref={bellRef}>
            <button onClick={() => { setNotifOpen((v) => !v); if (!notifOpen) void loadNotifications(true); }} aria-label="Notificações" className="relative rounded-xl p-2 text-ink-300 transition hover:bg-ink-800 hover:text-ink-100">
              <Bell size={19} />
              {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-500 px-1 text-[9px] font-bold text-ink-950">{unread > 99 ? '99+' : unread}</span>}
            </button>
            {notifOpen && (
              <div className="fixed right-3 top-14 z-50 w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-ink-700 bg-ink-850 shadow-2xl animate-fade-up md:absolute md:right-0 md:top-12 md:w-[380px]">
                <div className="flex items-center justify-between border-b border-ink-700/60 px-4 py-3">
                  <div className="text-sm font-semibold text-ink-100">Notificações</div>
                  <button onClick={async () => { try { await api('/api/notifications/read-all', { method: 'POST', json: {} }); await loadNotifications(); } catch (e) { toast.error(errorMessage(e)); } }} className="flex items-center gap-1 text-[11px] font-medium text-brand-300 hover:text-brand-200 disabled:opacity-40" disabled={!unread}><CheckCheck size={13} /> Marcar todas como lidas</button>
                </div>
                <div className="max-h-[420px] overflow-y-auto">
                  {notifLoading ? <div className="flex justify-center py-8"><Spinner /></div> : notifs.length === 0 ? <div className="px-4 py-10 text-center text-xs text-ink-400">Nenhuma notificação por enquanto.</div> : notifs.map((n) => (
                    <button key={n.id} onClick={async () => { if (!n.read_at) { try { await api(`/api/notifications/${n.id}/read`, { method: 'POST', json: {} }); } catch { /* ignora */ } } setNotifOpen(false); if (n.link) navigate(n.link); void loadNotifications(); }}
                      className={cn('flex w-full items-start gap-2.5 border-b border-ink-800/70 px-4 py-3 text-left transition hover:bg-ink-800/70', !n.read_at && 'bg-brand-500/[.04]')}>
                      <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.read_at ? 'bg-ink-600' : 'bg-brand-400')} />
                      <span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-ink-100">{n.title}</span>{n.body && <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-400">{n.body}</span>}<span className="mt-1 block text-[10px] text-ink-500">{relativeTime(n.created_at)}</span></span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="hidden items-center gap-2 sm:flex"><Avatar name={me.user.name} size="xs" /><span className="hidden max-w-[130px] truncate text-xs font-medium text-ink-200 xl:block">{me.active_org.name}</span></div>
        </div>
      </header>

      <main className="pt-14 md:pt-16 lg:pl-[252px]">
        {isInbox ? <Outlet /> : <div className="mx-auto w-full max-w-[1500px] p-4 md:p-6 lg:p-7"><Outlet /></div>}
      </main>
    </div>
  );
}
