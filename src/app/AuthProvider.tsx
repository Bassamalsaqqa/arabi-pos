import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AuthSession, Register, Store, Tenant, User } from "@/types";
import { api } from "@/services/api";
import { setPreferenceScope } from "@/services/preferences";

interface AuthContextValue {
  user: User | null;
  tenant: Tenant | null;
  selectedStore: Store | null;
  stores: Store[];
  abilities: string[];
  register: Register | null;
  loading: boolean;
  login: (companyCode: string, username: string, password: string, rememberCompany?: boolean) => Promise<AuthSession>;
  logout: () => Promise<void>;
  selectStore: (storeId: string) => Promise<AuthSession>;
  refreshSession: () => Promise<void>;
  selectRegister: (registerId: string) => Promise<void>;
  switchStaff: (userId: string, pin: string) => Promise<void>;
  /** Hook AppShell uses to clear React Query / held carts when branch changes. */
  setOnStoreChange: (cb: ((storeId: string) => void) | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [onStoreChange, setOnStoreChange] = useState<((id: string) => void) | null>(null);

  const refreshSession = useCallback(async () => {
    const s = await api.auth.current();
    setPreferenceScope(s);
    setSession(s);
  }, []);

  useEffect(() => {
    api.auth.current()
      .then((s) => { setPreferenceScope(s); setSession(s); })
      .catch(() => { setPreferenceScope(null); setSession(null); })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (companyCode: string, username: string, password: string, rememberCompany?: boolean) => {
    const s = await api.auth.login(companyCode, username, password, rememberCompany);
    setPreferenceScope(s);
    setSession(s);
    return s;
  }, []);

  const logout = useCallback(async () => {
    await api.auth.logout();
    setPreferenceScope(null);
    setSession(null);
  }, []);

  const selectStore = useCallback(async (storeId: string) => {
    const s = await api.auth.selectStore(storeId);
    setPreferenceScope(s);
    setSession(s);
    if (onStoreChange) onStoreChange(storeId);
    return s;
  }, [onStoreChange]);

  const selectRegister = useCallback(async (registerId: string) => {
    await api.staffAccess.selectRegister(registerId);
    await refreshSession();
  }, [refreshSession]);

  const switchStaff = useCallback(async (userId: string, pin: string) => {
    const next = await api.staffAccess.switchUser(userId, pin);
    setPreferenceScope(next);
    setSession(next);
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user: session?.user ?? null,
    tenant: session?.tenant ?? null,
    selectedStore: session?.selectedStore ?? null,
    stores: session?.stores ?? [],
    abilities: session?.abilities ?? [],
    register: session?.register ?? null,
    loading,
    login,
    logout,
    selectStore,
    refreshSession,
    selectRegister,
    switchStaff,
    setOnStoreChange: (cb) => setOnStoreChange(() => cb),
  }), [session, loading, login, logout, selectStore, refreshSession, selectRegister, switchStaff]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
