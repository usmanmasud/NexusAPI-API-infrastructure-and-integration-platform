import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, getOrgId, post, setOrgId } from './api';

export type Role = 'owner' | 'admin' | 'developer' | 'viewer';
export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  plan: string;
  role: Role;
}
export interface User {
  id: string;
  email: string;
  name: string;
  createdAt: number;
}

interface AuthState {
  loading: boolean;
  user: User | null;
  orgs: OrgSummary[];
  org: OrgSummary | null;
  switchOrg: (id: string) => void;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
  can: (min: Role) => boolean;
}

const RANK: Record<Role, number> = { viewer: 1, developer: 2, admin: 3, owner: 4 };
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => get<{ user: User; orgs: OrgSummary[] }>('/auth/me').catch(() => null),
    staleTime: 60_000,
  });

  const orgs = me.data?.orgs ?? [];
  const org = orgs.find((o) => o.id === getOrgId()) ?? orgs[0] ?? null;
  if (org && org.id !== getOrgId()) setOrgId(org.id);

  const switchOrg = useCallback(
    (id: string) => {
      setOrgId(id);
      qc.invalidateQueries();
    },
    [qc],
  );

  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    setOrgId(null);
    qc.clear();
    window.location.href = '/login';
  }, [qc]);

  const value = useMemo<AuthState>(
    () => ({
      loading: me.isLoading,
      user: me.data?.user ?? null,
      orgs,
      org,
      switchOrg,
      refresh: () => me.refetch(),
      logout,
      can: (min: Role) => !!org && RANK[org.role] >= RANK[min],
    }),
    [me.isLoading, me.data, org, orgs, switchOrg, logout, me],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
