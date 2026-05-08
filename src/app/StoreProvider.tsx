import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Store } from "@/types";
import { api } from "@/services/api";

interface StoreContextValue {
  store: Store | null;
  refresh: () => Promise<void>;
  setStore: (s: Store) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<Store | null>(null);

  const refresh = async () => {
    const s = await api.store.getCurrentStore();
    setStore(s);
  };

  useEffect(() => {
    refresh();
  }, []);

  const value = useMemo(() => ({ store, refresh, setStore }), [store]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}

/** Helper: returns currency code (defaults to EGP) for use with formatMoney. */
export function useCurrency() {
  const { store } = useStore();
  return store?.currency ?? "ILS";
}
