'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import type { PermissionKey } from '@ess/shared';
import { ApiError, apiRequest, setCachedCsrfToken } from '@/lib/api-client';

export interface AuthSessionState {
  user: {
    id: string;
    email: string;
    name: string;
    mfaEnabled?: boolean;
  };
  roles: string[];
  permissions: PermissionKey[];
}

interface AuthContextValue {
  session: AuthSessionState | null;
  loading: boolean;
  error: string | null;
  hasPermission: (permission: PermissionKey) => boolean;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const me = await apiRequest<AuthSessionState & { csrfToken: string }>('/api/v1/auth/me');
      setCachedCsrfToken(me.csrfToken);
      setSession({
        user: me.user,
        roles: me.roles,
        permissions: me.permissions,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSession(null);
        router.replace('/login');
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to verify session');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const signOut = useCallback(async () => {
    try {
      await apiRequest<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setCachedCsrfToken(null);
      setSession(null);
      router.replace('/login');
    }
  }, [router]);

  const hasPermission = useCallback(
    (permission: PermissionKey) => {
      return session?.permissions.includes(permission) ?? false;
    },
    [session],
  );

  const value = useMemo(
    () => ({ session, loading, error, hasPermission, refreshSession, signOut }),
    [session, loading, error, hasPermission, refreshSession, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
