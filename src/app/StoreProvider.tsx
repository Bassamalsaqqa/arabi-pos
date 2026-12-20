import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Store } from "@/types";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useAuth } from "./AuthProvider";

interface StoreContextValue {
  store: Store | null;
  failed: boolean;
  refresh: () => Promise<void>;
  setStore: (s: Store) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const { selectedStore, user } = useAuth();
  const id = selectedStore?.id;
  const scope = id && user ? [user.tenantId, user.id, user.role, id].join(":") : null;
  const [result, setResult] = useState<{ scope: string; value: Store | null }>();
  const generation = useRef(0);
  const activeScope = useRef(scope);
  activeScope.current = scope;

  const setStore = useCallback((value: Store) => {
    if (scope && scope === activeScope.current && value.id === id) setResult({ scope, value });
  }, [scope, id]);

  const refresh = useCallback(async () => {
    if (!scope || scope !== activeScope.current) return;
    const request = ++generation.current;
    try {
      const store = await api.store.getCurrentStore();
      if (store.id !== id) throw new Error("Store changed");
      if (request === generation.current) setStore(store);
    } catch (error) {
      if (request === generation.current && scope === activeScope.current) setResult({ scope, value: null });
      throw error;
    }
  }, [scope, id, setStore]);

  useEffect(() => {
    if (!scope) setResult(undefined);
    else void refresh().catch(() => undefined);
  }, [scope, refresh]);

  const store = result?.scope === scope ? result.value : null;
  const { applyStoreDefault } = useI18n();
  const defaultLocale = store?.settings?.localization.defaultLocale;
  useEffect(() => { applyStoreDefault(defaultLocale); }, [applyStoreDefault, defaultLocale]);
  const failed = result?.scope === scope && !store;
  const value = useMemo(() => ({ store, failed, refresh, setStore }), [store, failed, refresh, setStore]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}

export function useCurrency() {
  return useStore().store?.currency ?? "ILS";
}
