import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

interface TopBarSlotContextValue {
  actions: ReactNode;
  setActions: (node: ReactNode) => void;
}

const TopBarSlotContext = createContext<TopBarSlotContextValue | null>(null);

export function TopBarSlotProvider({ children }: { children: ReactNode }) {
  const [actions, setActionsState] = useState<ReactNode>(null);
  const setActions = useCallback((node: ReactNode) => setActionsState(node), []);
  const value = useMemo(() => ({ actions, setActions }), [actions, setActions]);
  return <TopBarSlotContext.Provider value={value}>{children}</TopBarSlotContext.Provider>;
}

export function useTopBarSlot() {
  const ctx = useContext(TopBarSlotContext);
  if (!ctx) throw new Error("useTopBarSlot must be used within TopBarSlotProvider");
  return ctx;
}

/** Convenience hook: mounts node into the slot for the lifetime of the calling component. */
export function useTopBarActions(node: ReactNode, deps: React.DependencyList = []) {
  const { setActions } = useTopBarSlot();
  useEffect(() => {
    setActions(node);
    return () => setActions(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
