import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }

export function formatTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
export function dayLabel(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date(); const y = new Date(); y.setDate(y.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, today)) return 'Hoje';
  if (same(d, y)) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined });
}
export function relativeTime(iso?: string | null): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '—';
  const diff = Date.now() - t;
  if (diff < 60000) return 'agora';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} min`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} h`;
  if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)} d`;
  return formatDate(iso);
}
export function formatListTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return formatTime(iso);
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: d.getFullYear() !== now.getFullYear() ? '2-digit' : undefined });
}
export function formatDuration(seconds?: number | null): string {
  if (seconds == null) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60); const s = Math.round(seconds % 60);
  if (m < 60) return s ? `${m}min ${s}s` : `${m}min`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}min`;
}
export function formatCurrency(value?: number | null): string {
  return (value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
export function formatNumber(n?: number | null): string {
  return (n || 0).toLocaleString('pt-BR');
}
export function initials(name?: string | null): string {
  const clean = (name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
export function avatarColor(seed?: string | null): string {
  const palette = ['#16b866', '#0ea5e9', '#8b5cf6', '#f59e0b', '#ec4899', '#14b8a6', '#f97316', '#6366f1'];
  let hash = 0; const s = seed || 'x';
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}
export function formatPhone(phone?: string | null): string {
  const d = (phone || '').replace(/\D/g, '');
  if (!d) return '—';
  if (d.length === 13 && d.startsWith('55')) return `+55 (${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12 && d.startsWith('55')) return `+55 (${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `+${d}`;
}
export function formatBytes(bytes?: number | null): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
export function todayISO(offsetDays = 0): string {
  const d = new Date(); d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const ROLE_LABELS: Record<string, string> = { owner: 'Administrador principal', admin: 'Administrador', supervisor: 'Supervisor', operator: 'Operador' };
export const CONV_STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: 'Em atendimento', cls: 'bg-brand-500/10 text-brand-300 border border-brand-500/20' },
  waiting: { label: 'Aguardando', cls: 'bg-amber-500/10 text-amber-300 border border-amber-500/20' },
  closed: { label: 'Finalizada', cls: 'bg-ink-700/60 text-ink-300 border border-ink-600' },
};
export const WA_STATUS: Record<string, { label: string; cls: string; dot: string }> = {
  connected: { label: 'Conectado', cls: 'bg-brand-500/10 text-brand-300 border border-brand-500/20', dot: 'bg-brand-400' },
  disconnected: { label: 'Desconectado', cls: 'bg-ink-700/60 text-ink-300 border border-ink-600', dot: 'bg-ink-400' },
  connecting: { label: 'Conectando', cls: 'bg-sky-500/10 text-sky-300 border border-sky-500/20', dot: 'bg-sky-400 animate-pulse' },
  awaiting_qr: { label: 'Aguardando leitura do QR', cls: 'bg-sky-500/10 text-sky-300 border border-sky-500/20', dot: 'bg-sky-400 animate-pulse' },
  reconnecting: { label: 'Reconectando', cls: 'bg-amber-500/10 text-amber-300 border border-amber-500/20', dot: 'bg-amber-400 animate-pulse' },
  error: { label: 'Erro', cls: 'bg-red-500/10 text-red-300 border border-red-500/20', dot: 'bg-red-400' },
};
export const KNOWLEDGE_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pendente', cls: 'bg-amber-500/10 text-amber-300 border border-amber-500/20' },
  approved: { label: 'Aprovado', cls: 'bg-brand-500/10 text-brand-300 border border-brand-500/20' },
  rejected: { label: 'Rejeitado', cls: 'bg-red-500/10 text-red-300 border border-red-500/20' },
};
export const EXEC_STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: 'Agendado', cls: 'bg-sky-500/10 text-sky-300 border border-sky-500/20' },
  processing: { label: 'Processando', cls: 'bg-sky-500/10 text-sky-300 border border-sky-500/20' },
  executed: { label: 'Executado', cls: 'bg-brand-500/10 text-brand-300 border border-brand-500/20' },
  skipped: { label: 'Ignorado', cls: 'bg-ink-700/60 text-ink-300 border border-ink-600' },
  failed: { label: 'Falhou', cls: 'bg-red-500/10 text-red-300 border border-red-500/20' },
  cancelled: { label: 'Cancelado', cls: 'bg-ink-700/60 text-ink-300 border border-ink-600' },
};

export const EMOJIS = ['😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '🙌', '👏', '👍', '👎', '🙏', '💪', '🤝', '👋', '✅', '❌', '⚠️', '🔥', '✨', '🎉', '❤️', '💚', '💡', '📌', '📅', '⏰', '💰', '💳', '📦', '🚀', '📱', '💬', '📎', '📄', '🖼️', '🎯', '😉', '😅', '😢', '😡', '🤯', '🥳', '😴', '🤝', '👌', '🫡', '🙋'];
