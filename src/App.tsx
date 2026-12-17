import React from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from './contexts/AuthContext';
import { RealtimeProvider } from './contexts/RealtimeContext';
import Layout, { Logo } from './components/Layout';
import { Button, Spinner } from './components/ui';
import { ForgotPasswordPage, ForcePasswordChange, InvitePage, LoginPage, RegisterPage, ResetPasswordPage } from './pages/AuthPages';
import Dashboard from './pages/Dashboard';
import WhatsAppPage from './pages/WhatsApp';
import InboxPage from './pages/Inbox';
import AIPage from './pages/AI';
import TrainingPage from './pages/Training';
import ContactsPage from './pages/Contacts';
import CategoriesPage from './pages/Categories';
import OperatorsPage from './pages/Operators';
import AutomationsPage from './pages/Automations';
import ReportsPage from './pages/Reports';
import SettingsPage from './pages/Settings';
import CompaniesPage from './pages/Companies';
import CampaignsPage from './pages/Campaigns';

function FullScreenLoader() {
  return <div className="auth-bg flex min-h-dvh flex-col items-center justify-center gap-5"><Logo /><div className="flex items-center gap-2 text-xs text-ink-400"><Spinner className="h-4 w-4" /> Carregando seu ambiente...</div></div>;
}

function PublicOnly() {
  const { me, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (me) return <Navigate to={me.active_org?.role === 'operator' ? '/conversas' : '/'} replace />;
  return <Outlet />;
}

function Protected() {
  const { me, loading } = useAuth(); const location = useLocation();
  if (loading) return <FullScreenLoader />;
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (me.user.must_change_password) return <ForcePasswordChange />;
  return <RealtimeProvider><Layout /></RealtimeProvider>;
}

function Forbidden() {
  const { me, can } = useAuth();
  const fallback = can('conversations.view') ? '/conversations' : '/';
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/20 bg-amber-500/10 text-amber-300"><ShieldAlert size={26} /></div>
      <h1 className="font-display text-xl font-bold text-ink-50">Acesso não autorizado</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-400">Seu perfil ({me?.user.is_platform_admin ? 'Administrador principal' : me?.active_org.role_label}) não tem permissão para acessar esta área. Peça ao administrador da empresa para ajustar suas permissões.</p>
      <Link to={fallback} className="mt-5"><Button variant="secondary">Voltar para uma área permitida</Button></Link>
    </div>
  );
}

function Guard({ perm, anyPerm, platform, children }: { perm?: string; anyPerm?: string[]; platform?: boolean; children: React.ReactNode }) {
  const { me, can, isPlatformAdmin } = useAuth();
  if (platform && !isPlatformAdmin && me?.active_org.role !== 'owner') return <Forbidden />;
  if (perm && !can(perm)) return <Forbidden />;
  if (anyPerm && !anyPerm.some((p) => can(p))) return <Forbidden />;
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center px-6 text-center">
      <div className="font-display text-6xl font-extrabold text-ink-700">404</div>
      <h1 className="mt-3 font-display text-xl font-bold text-ink-50">Página não encontrada</h1>
      <p className="mt-2 text-sm text-ink-400">O endereço que você tentou abrir não existe nesta plataforma.</p>
      <Link to="/" className="mt-5"><Button>Ir para a visão geral</Button></Link>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<PublicOnly />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      </Route>
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/convite" element={<InvitePage />} />

      <Route element={<Protected />}>
        <Route index element={<Guard perm="conversations.view"><Dashboard /></Guard>} />
        <Route path="whatsapp" element={<Guard perm="whatsapp.manage"><WhatsAppPage /></Guard>} />
        <Route path="conversations" element={<Guard perm="conversations.view"><InboxPage /></Guard>} />
        <Route path="disparos" element={<Guard perm="conversations.reply"><CampaignsPage /></Guard>} />
        <Route path="ia" element={<Guard perm="ai.manage"><AIPage /></Guard>} />
        <Route path="treinamento" element={<Guard perm="ai.train"><TrainingPage /></Guard>} />
        <Route path="contatos" element={<Guard perm="contacts.view"><ContactsPage /></Guard>} />
        <Route path="kanban" element={<Navigate to="/contatos?view=kanban" replace />} />
        <Route path="categorias" element={<Guard perm="categories.manage"><CategoriesPage /></Guard>} />
        <Route path="operadores" element={<Guard perm="operators.manage"><OperatorsPage /></Guard>} />
        <Route path="automacoes" element={<Guard perm="automations.manage"><AutomationsPage /></Guard>} />
        <Route path="relatorios" element={<Guard perm="reports.view"><ReportsPage /></Guard>} />
        <Route path="configuracoes" element={<Guard perm="settings.manage"><SettingsPage /></Guard>} />
        <Route path="empresas" element={<Guard platform><CompaniesPage /></Guard>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
