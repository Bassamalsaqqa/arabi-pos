import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

// A peer can finish a tender or leave a reservation behind on cancel. The
// local journal only tells us when to check, never whether closing is safe.
export function useDrawerRelease(storeId: string | undefined, userId: string | undefined,
  sessionId: string | undefined, unresolved: number | null) {
  const client = useQueryClient();
  const [blockedStore, setBlockedStore] = useState<string>();
  const released = !!storeId && blockedStore === storeId && unresolved === 0;
  useEffect(() => {
    setBlockedStore(unresolved === 0 ? undefined : storeId);
    if (!released) return;
    const recheck = (queryKey: readonly unknown[]) => {
      const active = { queryKey, exact: true, type: "active" as const };
      // Refetch alone joins an unfinished first GET. Cancel it synchronously
      // before starting a new read, even if the request ignores AbortSignal.
      void client.cancelQueries(active);
      void client.refetchQueries(active);
    };
    recheck(["session", "card-returns", storeId, userId]);
    recheck(["session", "collection-returns", undefined]);
    if (sessionId) recheck(["session", "stats", sessionId]);
  }, [client, released, storeId, userId, sessionId, unresolved]);
  // Cover the render between the last local blocker and the new GETs.
  return released;
}
