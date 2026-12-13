import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';

export type Role = 'super_admin' | 'sales_manager' | 'sales_rep' | 'auditor';
export interface Me {
  id: number; name: string; email: string; role: Role; teamId: number | null; mfaEnabled: boolean; monitoringAck: boolean;
  team: { id: number; name: string; region: string } | null; org: { id: number; name: string }; unreadAlerts: number;
}

interface AuthCtx { me: Me | null; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void> }
const Ctx = createContext<AuthCtx>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { setMe(await api.get<Me>('/auth/me')); } catch { setMe(null); } finally { setLoading(false); }
  }, []);
  const logout = useCallback(async () => { try { await api.post('/auth/logout'); } finally { setMe(null); } }, []);
  useEffect(() => {
    refresh();
    const onUnauth = () => setMe(null);
    window.addEventListener('sp:unauthorized', onUnauth);
    return () => window.removeEventListener('sp:unauthorized', onUnauth);
  }, [refresh]);
  return <Ctx.Provider value={{ me, loading, refresh, logout }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: 'Super Admin', sales_manager: 'Sales Manager', sales_rep: 'Sales Representative', auditor: 'Auditor',
};
