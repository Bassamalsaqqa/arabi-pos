import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AuthSession, Register, Store, SubscriptionAccess, Tenant, User } from "@/types";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { authTokens } from "@/services/authTokens";
import { toast } from "sonner";
import { useI18n } from "@/i18n/I18nProvider";
import { assignmentKey, cancelAssignment, clearSelectionIntent, finishAssignment, pendingAssignment, prepareAssignment, ticketScope, unsettledTicket } from "@/services/ticketStorage";
import { setPreferenceScope } from "@/services/preferences";

interface AuthContextValue {
  access?: SubscriptionAccess;
  restricted: boolean;
  user: User | null;
  tenant: Tenant | null;
  selectedStore: Store | null;
  stores: Store[];
  abilities: string[];
  register: Register | null;
  loading: boolean;
  unavailable: boolean;
  signedOut: boolean;
  login: (companyCode: string, username: string, password: string, rememberCompany?: boolean) => Promise<AuthSession>;
  logout: () => Promise<void>;
  selectStore: (storeId: string) => Promise<AuthSession>;
  refreshSession: () => Promise<void>;
  requireSessionCheck: () => void;
  selectRegister: (registerId: string, commandId?: string) => Promise<void>;
  switchStaff: (userId: string, pin: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const { t } = useI18n();
  const generation = useRef(0);
  const apply = useCallback((value: AuthSession | null) => {
    if (value?.register && value.selectedStore) {
      finishAssignment(value.selectedStore.id, value.user.id, value.register.id);
    }
    generation.current++;
    setPreferenceScope(value);
    setSession(value);
    if (value) setSignedOut(false);
    setUnavailable(false);
  }, []);

  const requireSessionCheck = useCallback(() => {
    generation.current++;
    setUnavailable(true);
  }, []);

  const refreshSession = useCallback(async () => {
    const id = ++generation.current;
    try {
      let value = await api.auth.current();
      if (!value?.register && value?.selectedStore && generation.current === id) {
        const store = value.selectedStore.id;
        const user = value.user.id;
        const intent = pendingAssignment(store, user);
        if (intent && navigator.locks) {
          await navigator.locks.request(assignmentKey(ticketScope(store, user)), { ifAvailable: true }, async lock => {
            if (!lock || generation.current !== id || intent !== pendingAssignment(store, user)) return;
            // The first read may have raced another tab's in-flight register selection.
            value = await api.auth.current();
            if (generation.current === id && value?.selectedStore?.id === store && value.user.id === user && !value.register) {
              clearSelectionIntent(store, user, intent);
            }
          });
        }
      }
      if (generation.current === id) apply(value);
    } catch (error) {
      if (generation.current === id) setUnavailable(true);
      throw error;
    }
  }, [apply]);

  useEffect(() => {
    void refreshSession().catch(() => undefined).finally(() => setLoading(false));
    const expire = () => { setSignedOut(true); apply(null); };
    const refresh = () => {
      if (authTokens.get("merchant") && navigator.onLine) void refreshSession().catch(() => undefined);
    };
    const restrict = (event: Event) => {
      const access = (event as CustomEvent<SubscriptionAccess>).detail;
      generation.current++;
      setSession(current => current && ({ ...current, access }));
    };
    window.addEventListener("pos:subscription", restrict);
    const stop = authTokens.listen("merchant", refresh);
    window.addEventListener("pos:merchant-expired", expire);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      stop();
      window.removeEventListener("pos:subscription", restrict);
      window.removeEventListener("pos:merchant-expired", expire);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [apply, refreshSession]);

  const access = session?.access;
  useEffect(() => {
    if (!access || access.mode === "restricted") return;
    // Use server time for the alarm. A workstation's local clock may be out of sync.
    const deadline = access.mode === "grace" ? access.graceEndsAt : access.endsAt;
    if (!deadline) return;
    const remaining = Date.parse(deadline) - Date.parse(access.serverTime);
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    const warning = remaining - 7 * 86400000;
    const next = access.mode === "full" && warning > 0 ? warning : remaining;
    const timer = window.setTimeout(() => {
      if (next === remaining && next <= 2_000_000_000) {
        setSession(current => current?.access === access ? { ...current, access: { ...access, mode: "restricted", reason: "expired" } } : current);
      }
      void refreshSession().catch(() => undefined);
    }, Math.min(next + 50, 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [access, refreshSession]);

  const protectPayments = useCallback(() => {
    if (!session?.selectedStore) return;
    const scope = ticketScope(session.selectedStore.id, session.user.id, session.register?.id);
    try {
      if (!unsettledTicket(scope)) return;
    } catch {
      throw new Error(t("pos.storageFailed"));
    }
    throw new Error(t("auth.counted"));
  }, [session, t]);

  const login = useCallback(async (companyCode: string, username: string, password: string, rememberCompany?: boolean) => {
    const value = await api.auth.login(companyCode, username, password, rememberCompany);
    apply(value);
    return value;
  }, [apply]);

  const logout = useCallback(async () => {
    try { await api.auth.logout(); }
    catch { toast.error(t("auth.localLogout")); }
    finally { setSignedOut(true); apply(null); }
  }, [apply, t]);

  const selectStore = useCallback(async (storeId: string) => {
    protectPayments();
    const value = await api.auth.selectStore(storeId);
    apply(value);
    return value;
  }, [apply, protectPayments]);

  const selectRegister = useCallback(async (registerId: string, commandId?: string) => {
    if (!session?.selectedStore) throw new Error(t("auth.switchFailure"));
    const storeId = session.selectedStore.id;
    const select = async () => {
      let claim;
      if (!session.register && commandId) {
        try {
          claim = prepareAssignment(storeId, session.user.id, registerId, commandId);
        } catch { throw new Error(t("team.busyDevice")); }
      } else protectPayments();
      const previous = authTokens.get("merchant");
      try {
        const register = await api.staffAccess.selectRegister(registerId, claim);
        if (register.storeId !== storeId || !register.active || previous !== authTokens.get("merchant")) {
          throw new Error(t("pos.checkRegister"));
        }
        apply({ ...session, register });
      } catch (error) {
        if (previous !== authTokens.get("merchant")) throw error;
        const confirmed = await api.auth.current().catch(() => {
          setUnavailable(true);
          throw error;
        });
        if (previous !== authTokens.get("merchant")) throw error;
        if (commandId && !confirmed?.register) {
          cancelAssignment(storeId, session.user.id, registerId, commandId);
        }
        apply(confirmed);
        if (!confirmed?.register?.active || confirmed.register.id !== registerId) throw error;
      } finally {
        if (previous === authTokens.get("merchant")) authTokens.refreshPeers("merchant");
      }
    };
    if (!commandId || !navigator.locks) return select();
    await navigator.locks.request(assignmentKey(ticketScope(storeId, session.user.id)), { ifAvailable: true }, lock => {
      if (!lock) throw new Error(t("team.busyDevice"));
      return select();
    });
  }, [session, t, protectPayments, apply]);

  const switchStaff = useCallback(async (userId: string, pin: string) => {
    protectPayments();
    const previous = authTokens.get("merchant");
    try {
      apply(await api.staffAccess.switchUser(userId, pin));
    } catch (error) {
      const rejected = error instanceof ApiError && [401, 403, 422, 429].includes(error.status);
      // A lost response can mean the old login has already been revoked.
      if (!rejected && previous && previous === authTokens.get("merchant")) await refreshSession().catch(() => undefined);
      throw error;
    }
  }, [protectPayments, apply, refreshSession]);

  const value = useMemo<AuthContextValue>(() => ({
    access: session?.access,
    restricted: session?.access?.mode === 'restricted',
    user: session?.user ?? null,
    tenant: session?.tenant ?? null,
    selectedStore: session?.selectedStore ?? null,
    stores: session?.stores ?? [],
    abilities: session?.abilities ?? [],
    register: session?.register ?? null,
    loading,
    unavailable,
    signedOut,
    login,
    logout,
    selectStore,
    refreshSession,
    requireSessionCheck,
    selectRegister,
    switchStaff,
  }), [session, loading, unavailable, signedOut, login, logout, selectStore, refreshSession, requireSessionCheck, selectRegister, switchStaff]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
