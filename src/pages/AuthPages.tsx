import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, Bot, CheckCircle2, Eye, EyeOff, GraduationCap, KeyRound, Lock, Mail, MessageSquareText, ShieldCheck, User, Workflow,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/toast';
import { Button, Field, Input, Notice, Spinner } from '../components/ui';
import { Logo } from '../components/Layout';
import { ROLE_LABELS } from '../lib/format';

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="auth-bg grid min-h-dvh lg:grid-cols-[1.05fr_.95fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden p-10 lg:flex xl:p-14">
        <div className="absolute -left-24 top-1/3 h-72 w-72 rounded-full bg-brand-500/10 blur-3xl" />
        <Logo />
        <div className="relative max-w-xl">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-brand-500/25 bg-brand-500/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-brand-300"><Bot size={13} /> IA NVIDIA + WhatsApp + CRM</div>
          <h2 className="font-display text-4xl font-extrabold leading-[1.12] tracking-tight text-ink-50 xl:text-[44px]">Atendimento inteligente no WhatsApp, <span className="text-gradient">do primeiro contato ao fechamento.</span></h2>
          <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-ink-300">A Monches reúne atendimento automático, equipe humana e CRM em uma plataforma multiempresa. A IA qualifica, responde com base no seu conhecimento e transfere para um operador quando precisa.</p>
          <div className="mt-9 grid grid-cols-2 gap-3">
            {[
              { icon: Bot, title: 'IA que atende 24h', desc: 'Respostas baseadas na sua base aprovada.' },
              { icon: MessageSquareText, title: 'Caixa de entrada completa', desc: 'Texto, mídias, áudios e histórico.' },
              { icon: Workflow, title: 'Automações reais', desc: 'Gatilhos, condições e acompanhamentos.' },
              { icon: ShieldCheck, title: 'Multiempresa e seguro', desc: 'Dados isolados por empresa e permissões.' },
            ].map((f) => (
              <div key={f.title} className="rounded-2xl border border-ink-700/60 bg-ink-900/50 p-4 backdrop-blur">
                <f.icon size={18} className="mb-2.5 text-brand-400" /><div className="text-sm font-semibold text-ink-100">{f.title}</div><div className="mt-1 text-xs leading-relaxed text-ink-400">{f.desc}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="relative text-[11px] text-ink-500">© {new Date().getFullYear()} Monches WhatsApp CRM · Plataforma própria de atendimento</div>
      </div>
      <div className="flex flex-col justify-center px-5 py-8 sm:px-10">
        <div className="mx-auto w-full max-w-[420px]">
          <div className="mb-8 lg:hidden"><Logo /></div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-50 sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-2 text-sm leading-relaxed text-ink-400">{subtitle}</p>}
          <div className="mt-7">{children}</div>
          {footer && <div className="mt-6 text-center text-sm text-ink-400">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

function PasswordInput({ value, onChange, placeholder, autoComplete, name, required = true, inputClassName }: { value: string; onChange: (v: string) => void; placeholder?: string; autoComplete?: string; name?: string; required?: boolean; inputClassName?: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder || '••••••••'} autoComplete={autoComplete} name={name} required={required} className={`pr-11 ${inputClassName || ''}`} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-ink-400 transition hover:text-ink-100">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
    </div>
  );
}

function FormError({ message }: { message: string }) {
  if (!message) return null;
  return <Notice tone="danger" className="mb-4">{message}</Notice>;
}

/* ------------------------------- Login ------------------------------- */
export function LoginPage() {
  const { refresh } = useAuth(); const navigate = useNavigate(); const location = useLocation() as any; const toast = useToast();
  const [login, setLogin] = useState(''); const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!login.trim() || !password) { setError('Informe usuário/e-mail e senha.'); return; }
    setLoading(true);
    try {
      const data = await api<{ role: string; active_org: any }>('/api/auth/login', { method: 'POST', json: { login: login.trim(), password } });
      await refresh();
      toast.success('Bem-vindo de volta!');
      const from = location.state?.from;
      navigate(from && from !== '/login' ? from : (data.role === 'operator' ? '/conversas' : '/'), { replace: true });
    } catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  };
  return (
    <AuthShell title="Entrar na plataforma" subtitle="Acesse seu ambiente de atendimento, CRM e inteligência artificial."
      footer={<>Acesso apenas por convite do administrador.</>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Usuário ou e-mail">
          <div className="relative"><User size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-500" /><Input value={login} onChange={(e) => setLogin(e.target.value)} placeholder="seu.usuario ou email@empresa.com" autoComplete="username" autoFocus className="pl-10" /></div>
        </Field>
        <Field label="Senha">
          <div className="relative"><Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 text-ink-500" /><PasswordInput value={password} onChange={setPassword} autoComplete="current-password" inputClassName="pl-10" /></div>
        </Field>
        <div className="flex justify-end"><Link to="/forgot-password" className="text-xs font-medium text-brand-300 hover:text-brand-200">Esqueci minha senha</Link></div>
        <Button type="submit" size="lg" className="w-full" loading={loading}>{loading ? 'Entrando...' : 'Entrar'} {!loading && <ArrowRight size={16} />}</Button>
        <p className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-ink-500"><ShieldCheck size={13} /> Conexão protegida · sessão com cookie seguro</p>
      </form>
    </AuthShell>
  );
}

/* ------------------------------- Registro ------------------------------- */
export function RegisterPage() {
  return (
    <AuthShell title="Cadastro desativado" subtitle="O acesso à plataforma é concedido apenas por convite do administrador."
      footer={<Link to="/login" className="font-semibold text-brand-300 hover:text-brand-200">Voltar para o login</Link>}>
      <Notice tone="info">O cadastro público está desativado. Peça um convite ao administrador para acessar a plataforma.</Notice>
    </AuthShell>
  );
}

/* ------------------------------- Esqueci a senha ------------------------------- */
export function ForgotPasswordPage() {
  const [email, setEmail] = useState(''); const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [sent, setSent] = useState(false); const [devLink, setDevLink] = useState<string | null>(null); const [message, setMessage] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError('Informe um e-mail válido.'); return; }
    setLoading(true);
    try {
      const data = await api('/api/auth/forgot-password', { method: 'POST', json: { email } });
      setMessage(data.message); setDevLink(data.dev_reset_url || null); setSent(true);
    } catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  };
  return (
    <AuthShell title="Recuperar senha" subtitle="Informe o e-mail cadastrado. Enviaremos um link seguro para criar uma nova senha, válido por 60 minutos."
      footer={<Link to="/login" className="font-semibold text-brand-300 hover:text-brand-200">Voltar para o login</Link>}>
      {sent ? (
        <div className="space-y-4">
          <Notice tone="success">{message}</Notice>
          {devLink && <Notice tone="info">Ambiente de desenvolvimento sem SMTP configurado. <a href={devLink} className="font-semibold underline">Abrir link de redefinição</a></Notice>}
          <Button variant="secondary" className="w-full" onClick={() => { setSent(false); setEmail(''); }}>Enviar para outro e-mail</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <FormError message={error} />
          <Field label="E-mail"><div className="relative"><Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-500" /><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com" autoComplete="email" autoFocus className="pl-10" /></div></Field>
          <Button type="submit" size="lg" className="w-full" loading={loading}>Enviar link de recuperação</Button>
        </form>
      )}
    </AuthShell>
  );
}

/* ------------------------------- Redefinir senha ------------------------------- */
export function ResetPasswordPage() {
  const [params] = useSearchParams(); const token = params.get('token') || ''; const navigate = useNavigate(); const toast = useToast();
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState(''); const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!token) { setError('Link inválido. Solicite uma nova recuperação de senha.'); return; }
    if (password.length < 4) { setError('A senha deve ter pelo menos 4 caracteres.'); return; }
    if (password !== confirm) { setError('As senhas não coincidem.'); return; }
    setLoading(true);
    try {
      await api('/api/auth/reset-password', { method: 'POST', json: { token, password } });
      toast.success('Senha redefinida. Entre com sua nova senha.');
      navigate('/login', { replace: true });
    } catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  };
  return (
    <AuthShell title="Criar nova senha" subtitle="Escolha uma senha forte. Todas as sessões abertas serão encerradas por segurança." footer={<Link to="/login" className="font-semibold text-brand-300 hover:text-brand-200">Ir para o login</Link>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={error} />
        {!token && <Notice tone="warning">Nenhum token foi encontrado no link. Solicite uma nova recuperação.</Notice>}
        <Field label="Nova senha" hint="Mínimo de 4 caracteres."><PasswordInput value={password} onChange={setPassword} autoComplete="new-password" /></Field>
        <Field label="Confirmar nova senha"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" /></Field>
        <Button type="submit" size="lg" className="w-full" loading={loading} disabled={!token}>Redefinir senha</Button>
      </form>
    </AuthShell>
  );
}

/* ------------------------------- Aceitar convite ------------------------------- */
export function InvitePage() {
  const [params] = useSearchParams(); const token = params.get('token') || ''; const navigate = useNavigate(); const toast = useToast(); const { refresh } = useAuth();
  const [info, setInfo] = useState<any>(null); const [loadError, setLoadError] = useState(''); const [loading, setLoading] = useState(true);
  const [name, setName] = useState(''); const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState(''); const [submitting, setSubmitting] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    if (!token) { setLoadError('Convite inválido: token ausente.'); setLoading(false); return; }
    api<any>(`/api/auth/invites/${encodeURIComponent(token)}`).then((d) => { setInfo(d); setName(d.name || ''); }).catch((e) => setLoadError(errorMessage(e))).finally(() => setLoading(false));
  }, [token]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!info) return;
    if (!info.existing_user) {
      if (name.trim().length < 2) { setError('Informe seu nome completo.'); return; }
      if (password.length < 4) { setError('A senha deve ter pelo menos 4 caracteres.'); return; }
      if (password !== confirm) { setError('As senhas não coincidem.'); return; }
    } else if (!password) { setError('Informe sua senha atual para entrar.'); return; }
    setSubmitting(true);
    try {
      await api(`/api/auth/invites/${encodeURIComponent(token)}/accept`, { method: 'POST', json: { name, password } });
      await refresh(); toast.success(`Você entrou em ${info.org_name}.`); navigate('/', { replace: true });
    } catch (err) { setError(errorMessage(err)); }
    finally { setSubmitting(false); }
  };
  return (
    <AuthShell title="Convite para a equipe" subtitle="Aceite o convite para acessar o ambiente da empresa com as permissões definidas pelo administrador." footer={<Link to="/login" className="font-semibold text-brand-300 hover:text-brand-200">Já tenho acesso? Entrar</Link>}>
      {loading ? <div className="flex justify-center py-10"><Spinner /></div> : loadError ? <Notice tone="danger">{loadError}</Notice> : info && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-brand-500/20 bg-brand-500/[.06] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-brand-400">Convite para</div>
            <div className="mt-1 font-display text-lg font-bold text-ink-50">{info.org_name}</div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-300"><span>E-mail: <b className="text-ink-100">{info.email}</b></span><span>Perfil: <b className="text-ink-100">{ROLE_LABELS[info.role] || info.role}</b></span></div>
          </div>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <FormError message={error} />
            {info.existing_user ? <Notice tone="info">Já existe uma conta com este e-mail. Informe sua senha atual para entrar e ser adicionado à empresa.</Notice> : (
              <>
                <Field label="Seu nome completo"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" autoComplete="name" /></Field>
                <Field label="Criar senha" hint="Mínimo de 4 caracteres."><PasswordInput value={password} onChange={setPassword} autoComplete="new-password" /></Field>
                <Field label="Confirmar senha"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" /></Field>
              </>
            )}
            {info.existing_user && <Field label="Sua senha atual"><PasswordInput value={password} onChange={setPassword} autoComplete="current-password" /></Field>}
            <Button type="submit" size="lg" className="w-full" loading={submitting}>Aceitar convite e entrar</Button>
          </form>
        </div>
      )}
    </AuthShell>
  );
}

/* ------------------------------- Troca obrigatória de senha ------------------------------- */
export function ForcePasswordChange() {
  const { me, refresh, logout } = useAuth(); const navigate = useNavigate(); const toast = useToast();
  const [current, setCurrent] = useState(''); const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!current) { setError('Informe a senha atual.'); return; }
    if (password.length < 4) { setError('A nova senha deve ter pelo menos 4 caracteres.'); return; }
    if (password !== confirm) { setError('A confirmação não coincide com a nova senha.'); return; }
    setLoading(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', json: { current_password: current, new_password: password } });
      await refresh(); toast.success('Senha atualizada com segurança.');
      navigate('/', { replace: true });
    } catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  };
  return (
    <div className="auth-bg flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center"><Logo /></div>
        <div className="surface p-6 sm:p-7">
          <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl border border-brand-500/25 bg-brand-500/10 text-brand-300"><KeyRound size={20} /></div>
          <h1 className="font-display text-xl font-bold text-ink-50">Defina uma nova senha</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-400">Olá, {me?.user.name}. Esta conta usa uma senha inicial de provisionamento. Para continuar, crie uma senha pessoal e forte.</p>
          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            <FormError message={error} />
            <Field label="Senha atual (inicial)"><PasswordInput value={current} onChange={setCurrent} autoComplete="current-password" /></Field>
            <Field label="Nova senha" hint="Mínimo de 4 caracteres. Diferente da senha atual."><PasswordInput value={password} onChange={setPassword} autoComplete="new-password" /></Field>
            <Field label="Confirmar nova senha"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" /></Field>
            <Button type="submit" size="lg" className="w-full" loading={loading}>Salvar nova senha e continuar</Button>
            <button type="button" onClick={async () => { await logout(); navigate('/login'); }} className="w-full py-1 text-center text-xs text-ink-400 transition hover:text-ink-200">Sair desta conta</button>
          </form>
        </div>
        <p className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-ink-500"><CheckCircle2 size={13} /> Sua senha é armazenada com hash seguro e nunca em texto puro.</p>
      </div>
    </div>
  );
}
