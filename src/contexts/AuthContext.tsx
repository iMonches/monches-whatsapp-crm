import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';

export interface OrgLite { id: string; name: string; slug: string; status: string; plan: string; role: string; role_label: string; }
export interface Me {
  user: { id: string; name: string; username: string | null; email: string; is_platform_admin: boolean; must_change_password: boolean; organizations: OrgLite[] };
  active_org: OrgLite;
  role: string;
  permissions: string[];
  smtp_configured: boolean;
  server_time: string;
}
interface AuthContextValue {
  me: Me | null; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void>; switchOrg: (orgId: string) => Promise<void>;
  can: (perm: string) => boolean; isPlatformAdmin: boolean;
}
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api<Me>('/api/auth/me');
      setMe(data);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const logout = useCallback(async () => {
    try { await api('/api/auth/logout', { method: 'POST', json: {} }); } catch { /* sessão já inválida */ }
    setMe(null);
  }, []);

  const switchOrg = useCallback(async (orgId: string) => {
    await api('/api/auth/switch-org', { method: 'POST', json: { org_id: orgId } });
    await refresh();
  }, [refresh]);

  const can = useCallback((perm: string) => Boolean(me && (me.user.is_platform_admin || me.permissions.includes(perm))), [me]);

  const value = useMemo<AuthContextValue>(() => ({
    me, loading, refresh, logout, switchOrg, can, isPlatformAdmin: Boolean(me?.user.is_platform_admin),
  }), [me, loading, refresh, logout, switchOrg, can]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth precisa estar dentro de AuthProvider');
  return ctx;
}
