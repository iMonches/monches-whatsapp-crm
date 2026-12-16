import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X, type LucideIcon } from 'lucide-react';
import { avatarColor, cn, initials } from '../lib/format';

/* ------------------------------- Button ------------------------------- */
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'success';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
};
export function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...rest }: ButtonProps) {
  const variants: Record<string, string> = {
    primary: 'brand-gradient text-ink-950 font-semibold hover:brightness-110 shadow-[0_8px_24px_-12px_rgba(52,211,128,.65)]',
    secondary: 'bg-ink-700/70 text-ink-100 hover:bg-ink-600 border border-ink-600/70',
    ghost: 'text-ink-300 hover:bg-ink-700/60 hover:text-ink-100',
    danger: 'bg-red-500/10 text-red-300 hover:bg-red-500/20 border border-red-500/25',
    outline: 'border border-ink-600 text-ink-200 hover:bg-ink-700/60 hover:text-ink-100',
    success: 'bg-brand-500/15 text-brand-300 hover:bg-brand-500/25 border border-brand-500/25',
  };
  const sizes: Record<string, string> = {
    sm: 'h-8 px-3 text-xs rounded-lg gap-1.5', md: 'h-10 px-4 text-sm rounded-xl gap-2', lg: 'h-11 px-5 text-sm rounded-xl gap-2',
    icon: 'h-9 w-9 rounded-lg justify-center',
  };
  return (
    <button
      className={cn('no-tap-highlight inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100', variants[variant], sizes[size], className)}
      disabled={disabled || loading} {...rest}
    >
      {loading && <Loader2 size={15} className="animate-spin" />}
      {children}
    </button>
  );
}

/* ------------------------------- Inputs ------------------------------- */
export function Input({ className, ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn('field', className)} {...rest} />;
}
export function Textarea({ className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn('field min-h-[92px] resize-y leading-relaxed', className)} {...rest} />;
}
export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn('field appearance-none bg-[length:16px] pr-9', className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%239baba5' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")", backgroundRepeat: 'no-repeat', backgroundPosition: 'right 12px center' }} {...rest}>{children}</select>;
}
export function Field({ label, hint, children, className }: { label?: string; hint?: string; children: React.ReactNode; className?: string }) {
  return <label className={cn('block', className)}>{label && <span className="label">{label}</span>}{children}{hint && <span className="mt-1.5 block text-[11px] leading-relaxed text-ink-400">{hint}</span>}</label>;
}
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition disabled:opacity-50', checked ? 'border-brand-500/50 bg-brand-500/80' : 'border-ink-600 bg-ink-700')}>
      <span className={cn('inline-block h-4 w-4 transform rounded-full bg-white shadow transition', checked ? 'translate-x-[22px]' : 'translate-x-[3px]')} />
    </button>
  );
}

/* ------------------------------- Badge ------------------------------- */
export function Badge({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn('chip', className || 'bg-ink-700/60 text-ink-200 border border-ink-600/60')}>{children}</span>;
}

/* ------------------------------- Modal ------------------------------- */
export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: {
  open: boolean; onClose: () => void; title: React.ReactNode; description?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  const widths = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm animate-fade-in sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" className={cn('flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-ink-700/70 bg-ink-850 shadow-2xl animate-fade-up sm:rounded-2xl', widths[size])}>
        <div className="flex items-start justify-between gap-4 border-b border-ink-700/60 px-5 py-4 sm:px-6">
          <div className="min-w-0"><h2 className="font-display text-base font-semibold text-ink-100 sm:text-lg">{title}</h2>{description && <p className="mt-1 text-xs leading-relaxed text-ink-400">{description}</p>}</div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-700 hover:text-ink-100"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && <div className="flex flex-col-reverse gap-2 border-t border-ink-700/60 bg-ink-900/40 px-5 py-4 sm:flex-row sm:justify-end sm:px-6">{footer}</div>}
      </div>
    </div>, document.body,
  );
}

/* ------------------------------- Estados ------------------------------- */
export function Spinner({ className }: { className?: string }) { return <Loader2 className={cn('animate-spin text-brand-400', className || 'h-5 w-5')} />; }
export function LoadingState({ label = 'Carregando...' }: { label?: string }) {
  return <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-400"><Spinner className="h-6 w-6" /><span className="text-sm">{label}</span></div>;
}
export function EmptyState({ icon: Icon, title, description, action }: { icon?: LucideIcon; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {Icon && <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-ink-700/70 bg-ink-800 text-ink-400"><Icon size={22} /></div>}
      <h3 className="font-display text-sm font-semibold text-ink-100">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-400">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-red-500/20 bg-red-500/10 text-red-300"><AlertTriangle size={20} /></div>
      <p className="max-w-md text-sm text-ink-200">{message}</p>
      {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}><RefreshCw size={14} /> Tentar novamente</Button>}
    </div>
  );
}
export function Avatar({ name, src, size = 'md', className, rounded = 'full' }: { name?: string | null; src?: string | null; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; className?: string; rounded?: 'full' | 'xl' }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  const sizes = { xs: 'h-7 w-7 text-[10px]', sm: 'h-9 w-9 text-xs', md: 'h-11 w-11 text-sm', lg: 'h-14 w-14 text-base', xl: 'h-20 w-20 text-xl' };
  const bg = avatarColor(name || 'x');
  if (src && !failed) {
    return <img src={src} alt={name || ''} onError={() => setFailed(true)} className={cn('shrink-0 object-cover', rounded === 'full' ? 'rounded-full' : 'rounded-2xl', sizes[size], className)} loading="lazy" />;
  }
  return (
    <div className={cn('flex shrink-0 select-none items-center justify-center font-semibold text-white', rounded === 'full' ? 'rounded-full' : 'rounded-2xl', sizes[size], className)} style={{ backgroundColor: bg }}>
      {initials(name)}
    </div>
  );
}
export function PageHeader({ title, subtitle, actions, icon: Icon }: { title: string; subtitle?: string; actions?: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          {Icon && <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-brand-500/20 bg-brand-500/10 text-brand-300"><Icon size={18} /></div>}
          <h1 className="font-display text-xl font-bold tracking-tight text-ink-100 sm:text-2xl">{title}</h1>
        </div>
        {subtitle && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
export function Tabs({ items, value, onChange, className }: { items: { key: string; label: string; count?: number; icon?: LucideIcon }[]; value: string; onChange: (k: string) => void; className?: string }) {
  return (
    <div className={cn('scrollbar-none flex gap-1 overflow-x-auto rounded-xl border border-ink-700/60 bg-ink-850/70 p-1', className)}>
      {items.map((it) => {
        const Icon = it.icon;
        return (
          <button key={it.key} type="button" onClick={() => onChange(it.key)}
            className={cn('no-tap-highlight flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition sm:text-sm', value === it.key ? 'bg-ink-700/80 text-ink-100 shadow-sm' : 'text-ink-400 hover:text-ink-200')}>
            {Icon && <Icon size={15} />}{it.label}
            {it.count !== undefined && <span className={cn('rounded-full px-1.5 py-0.5 text-[10px]', value === it.key ? 'bg-brand-500/15 text-brand-300' : 'bg-ink-700/70 text-ink-400')}>{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
export function Notice({ tone = 'info', children, className }: { tone?: 'info' | 'success' | 'warning' | 'danger'; children: React.ReactNode; className?: string }) {
  const map = {
    info: { cls: 'border-sky-500/20 bg-sky-500/[.07] text-sky-200', Icon: Info },
    success: { cls: 'border-brand-500/20 bg-brand-500/[.07] text-brand-200', Icon: CheckCircle2 },
    warning: { cls: 'border-amber-500/20 bg-amber-500/[.07] text-amber-200', Icon: AlertTriangle },
    danger: { cls: 'border-red-500/20 bg-red-500/[.07] text-red-200', Icon: AlertTriangle },
  }[tone];
  return <div className={cn('flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs leading-relaxed', map.cls, className)}><map.Icon size={16} className="mt-0.5 shrink-0" /><div className="min-w-0">{children}</div></div>;
}
export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-xl border border-ink-700 bg-ink-900/80 p-1 pl-3">
      <code className="min-w-0 flex-1 truncate text-[11px] text-ink-200">{value}</code>
      <Button type="button" size="sm" variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard indisponível */ } }}>{copied ? 'Copiado' : 'Copiar'}</Button>
    </div>
  );
}
