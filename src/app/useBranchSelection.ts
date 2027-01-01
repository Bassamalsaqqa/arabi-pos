import { createContext, useContext, useLayoutEffect } from "react";
import type { Store } from "@/types";

export const BranchContext = createContext<{
  pick: (branch: Store) => void;
  blocked: { current?: string };
  switching: boolean;
} | null>(null);

export function useBranchSelection() {
  const selection = useContext(BranchContext);
  if (!selection) throw new Error("Missing branch selection");
  return selection;
}

/** A till can have changes that haven't reached the local recovery journal. */
export function useTillBranchGuard(reason: string | undefined) {
  const selection = useContext(BranchContext);
  const blocked = selection?.blocked;
  useLayoutEffect(() => {
    if (!blocked) return;
    blocked.current = reason;
    return () => { blocked.current = undefined; };
  }, [blocked, reason]);
  return selection?.switching;
}
