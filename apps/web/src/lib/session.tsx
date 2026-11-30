'use client';

import { can as canRole, type Permission } from '@mrs/shared-types';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setSessionEndHandler, tokens } from './api';
import type { Branch, Profile } from './types';

interface SessionValue {
  user: Profile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<Profile>;
  signup: (body: Record<string, unknown>) => Promise<Profile>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
  can: (p: Permission) => boolean;
  branches: Branch[];
  branchId: string | null;
  branch: Branch | null;
  setBranchId: (id: string) => void;
  reloadBranches: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);
const BRANCH_KEY = 'mrs.branch';

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchIdState] = useState<string | null>(null);

  const loadBranches = useCallback(async (profile: Profile | null) => {
    if (!profile?.organizationId) {
      setBranches([]);
      setBranchIdState(null);
      return;
    }
    const list = await api<Branch[]>('/branches').catch(() => [] as Branch[]);
    setBranches(list);
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(BRANCH_KEY) : null;
    const pick = list.find((b) => b.id === saved) ?? list.find((b) => b.isActive) ?? list[0] ?? null;
    setBranchIdState(pick?.id ?? null);
  }, []);

  const reload = useCallback(async () => {
    if (!tokens.get()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await api<Profile>('/auth/me');
      setUser(me);
      await loadBranches(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [loadBranches]);

  useEffect(() => {
    setSessionEndHandler(() => {
      setUser(null);
      router.replace('/login');
    });
    void reload();
  }, [reload, router]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api<{ accessToken: string; refreshToken: string; user: Profile }>('/auth/login', {
        method: 'POST',
        body: { email, password },
        auth: false,
      });
      tokens.set(res);
      setUser(res.user);
      await loadBranches(res.user);
      return res.user;
    },
    [loadBranches],
  );

  const signup = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await api<{ accessToken: string; refreshToken: string; user: Profile }>('/auth/signup', { method: 'POST', body, auth: false });
      tokens.set(res);
      setUser(res.user);
      await loadBranches(res.user);
      return res.user;
    },
    [loadBranches],
  );

  const logout = useCallback(async () => {
    const t = tokens.get();
    tokens.clear();
    setUser(null);
    if (t) await api('/auth/logout', { method: 'POST', body: { refreshToken: t.refreshToken }, auth: false }).catch(() => undefined);
    router.replace('/login');
  }, [router]);

  const setBranchId = useCallback((id: string) => {
    setBranchIdState(id);
    try {
      window.localStorage.setItem(BRANCH_KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo<SessionValue>(
    () => ({
      user,
      loading,
      login,
      signup,
      logout,
      reload,
      can: (p) => (user ? canRole(user.role, p) : false),
      branches,
      branchId,
      branch: branches.find((b) => b.id === branchId) ?? null,
      setBranchId,
      reloadBranches: () => loadBranches(user),
    }),
    [user, loading, login, signup, logout, reload, branches, branchId, setBranchId, loadBranches],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

/** Where each role lands after signing in. */
export function homeFor(user: Profile): string {
  switch (user.role) {
    case 'SUPER_ADMIN':
      return '/admin';
    case 'KITCHEN':
      return '/app/kitchen';
    case 'WAITER':
      return '/app/floor';
    case 'CASHIER':
      return '/app/pos';
    default:
      return '/app';
  }
}
