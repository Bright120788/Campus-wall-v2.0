import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, setCsrfToken } from './api';
import type { SelfUser } from './types';

interface AuthContextValue {
  user: SelfUser | null;
  loading: boolean;
  isAdmin: boolean;
  signIn: (nickname: string, password: string, remember?: boolean) => Promise<SelfUser>;
  signInWithEmail: (email: string, code: string, remember?: boolean) => Promise<SelfUser>;
  adoptSession: (user: SelfUser, csrfToken: string) => void;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface SessionPayload {
  user: SelfUser;
  csrfToken: string;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SelfUser | null>(null);
  const [loading, setLoading] = useState(true);

  const adoptSession = useCallback((nextUser: SelfUser, csrfToken: string) => {
    setCsrfToken(csrfToken);
    setUser(nextUser);
  }, []);

  const clearSession = useCallback(() => {
    setCsrfToken(null);
    setUser(null);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.get<SessionPayload>('/api/auth/me', {
        skipUnauthorizedEvent: true,
      });
      adoptSession(data.user, data.csrfToken);
    } catch {
      clearSession();
    } finally {
      setLoading(false);
    }
  }, [adoptSession, clearSession]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onUnauthorized = () => clearSession();
    window.addEventListener('wall:unauthorized', onUnauthorized);
    return () => window.removeEventListener('wall:unauthorized', onUnauthorized);
  }, [clearSession]);

  const signIn = useCallback(
    async (nickname: string, password: string, remember = false) => {
      const data = await api.post<SessionPayload>('/api/auth/login', { nickname, password, remember });
      adoptSession(data.user, data.csrfToken);
      return data.user;
    },
    [adoptSession],
  );

  const signInWithEmail = useCallback(
    async (email: string, code: string, remember = false) => {
      const data = await api.post<SessionPayload>('/api/auth/email/verify', { email, code, remember });
      adoptSession(data.user, data.csrfToken);
      return data.user;
    },
    [adoptSession],
  );

  const signOut = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // The local session is cleared even if the network is unavailable.
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isAdmin: user?.role === 'admin',
      signIn,
      signInWithEmail,
      adoptSession,
      signOut,
      refresh,
    }),
    [user, loading, signIn, signInWithEmail, adoptSession, signOut, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
