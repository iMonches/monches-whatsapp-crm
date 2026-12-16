import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';

type Handler = (data: any) => void;
interface RealtimeContextValue { subscribe: (event: string, handler: Handler) => () => void; connected: boolean; }
const RealtimeContext = createContext<RealtimeContextValue | null>(null);

const EVENTS = ['ready', 'message', 'conversation_update', 'whatsapp_status', 'whatsapp_qr', 'whatsapp_removed', 'notification', 'contact_update', 'categories_update', 'pipeline_update', 'automations_update'];

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  const listeners = useRef<Map<string, Set<Handler>>>(new Map());
  const [connected, setConnected] = useState(false);
  const orgId = me?.active_org?.id;

  useEffect(() => {
    if (!orgId) { setConnected(false); return; }
    let closed = false;
    const es = new EventSource('/api/events');
    es.onopen = () => { if (!closed) setConnected(true); };
    es.onerror = () => { if (!closed) setConnected(false); };
    for (const ev of EVENTS) {
      es.addEventListener(ev, (e: MessageEvent) => {
        let data: any = null;
        try { data = JSON.parse(e.data); } catch { data = null; }
        if (ev === 'ready') setConnected(true);
        const set = listeners.current.get(ev);
        if (set) for (const h of [...set]) { try { h(data); } catch (err) { console.error('[realtime]', err); } }
      });
    }
    return () => { closed = true; es.close(); setConnected(false); };
  }, [orgId]);

  const subscribe = useCallback((event: string, handler: Handler) => {
    let set = listeners.current.get(event);
    if (!set) { set = new Set(); listeners.current.set(event, set); }
    set.add(handler);
    return () => { set!.delete(handler); };
  }, []);

  const value = useMemo(() => ({ subscribe, connected }), [subscribe, connected]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error('useRealtime precisa estar dentro de RealtimeProvider');
  return ctx;
}
