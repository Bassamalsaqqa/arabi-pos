import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Store } from "@/types";
import { api } from "@/services/api";
import { useAuth } from "./AuthProvider";

interface StoreContextValue {
  store: Store | null;
  refresh: () => Promise<void>;
  setStore: (s: Store) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<Store | null>(null);
  const { selectedStore } = useAuth();
  const selectedStoreId = selectedStore?.id;

  const refresh = useCallback(async () => {
    const s = await api.store.getCurrentStore();
    setStore(s);
  }, []);

  // Refresh whenever the auth-selected store id changes (login, branch switch, logout).
  useEffect(() => {
    if (!selectedStoreId) {
      setStore(null);
      return;
    }
    void refresh().catch(() => setStore(null));
  }, [selectedStoreId, refresh]);

  const value = useMemo(() => ({ store, refresh, setStore }), [store, refresh]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}

/** Currency code helper (defaults to ILS, the SaaS default). */
export function useCurrency() {
  const { store } = useStore();
  return store?.currency ?? "ILS";
}
