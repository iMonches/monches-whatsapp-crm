import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '../lib/format';

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; kind: ToastKind; message: string; }
interface ToastContextValue { toast: (kind: ToastKind, message: string) => void; success: (message: string) => void; error: (message: string) => void; info: (message: string) => void; }
const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const remove = useCallback((id: number) => setItems((prev) => prev.filter((t) => t.id !== id)), []);
  const toast = useCallback((kind: ToastKind, message: string) => {
    const id = ++seq.current;
    setItems((prev) => [...prev.slice(-3), { id, kind, message }]);
    setTimeout(() => remove(id), kind === 'error' ? 6500 : 4200);
  }, [remove]);
  const value = useMemo<ToastContextValue>(() => ({
    toast, success: (m) => toast('success', m), error: (m) => toast('error', m), info: (m) => toast('info', m),
  }), [toast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[250] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:top-auto sm:items-end sm:px-0">
        {items.map((t) => {
          const Icon = t.kind === 'success' ? CheckCircle2 : t.kind === 'error' ? AlertTriangle : Info;
          return (
            <div key={t.id} className={cn('pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm shadow-2xl backdrop-blur-xl animate-fade-up',
              t.kind === 'success' ? 'border-brand-500/25 bg-ink-850/95 text-brand-100' : t.kind === 'error' ? 'border-red-500/30 bg-ink-850/95 text-red-100' : 'border-ink-600 bg-ink-850/95 text-ink-100')}>
              <Icon size={17} className={cn('mt-0.5 shrink-0', t.kind === 'success' ? 'text-brand-400' : t.kind === 'error' ? 'text-red-400' : 'text-sky-400')} />
              <span className="min-w-0 flex-1 leading-relaxed">{t.message}</span>
              <button onClick={() => remove(t.id)} aria-label="Fechar aviso" className="rounded-md p-0.5 opacity-60 transition hover:opacity-100"><X size={15} /></button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast precisa estar dentro de ToastProvider');
  return ctx;
}
