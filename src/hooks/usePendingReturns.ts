import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";

export function usePendingReturns(enabled: boolean, claimId?: string) {
  const pending = useQuery({
    // Never let a cached drawer list authorize a new physical payout.
    queryKey: ["session", "collection-returns", claimId],
    queryFn: api.customerDebts.pendingReturns, enabled, gcTime: 0, staleTime: 0, retry: false,
    refetchOnWindowFocus: "always", refetchInterval: claimId ? 10000 : false,
  });
  const { refetch } = pending;
  useEffect(() => {
    // Switching windows on a counter does not always change tab visibility.
    if (!enabled || !claimId) return;
    const check = () => { void refetch({ cancelRefetch: false }); };
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [enabled, claimId, refetch]);
  return pending;
}
