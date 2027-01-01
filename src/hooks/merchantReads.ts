import { storeDay } from "@/utils/storeTime";
import { useEffect } from "react";
import { type QueryClient, type QueryKey, useQueryClient } from "@tanstack/react-query";

export function merchantSnapshot({ queryKey: [root, view] }: { queryKey: QueryKey }) {
  return (root === "products" && view === "catalog") || root === "report" ||
    (root === "reports" && (view === "range" || view === "exceptions")) ||
    (root === "orders" && view === "recent");
}

export function refreshMerchantReads(client: QueryClient) {
  const filters = { predicate: merchantSnapshot };
  // Invalidation alone joins a pending first read, even if it predates the write.
  void client.cancelQueries(filters);
  void client.invalidateQueries(filters);
}

export function useMerchantReturn(day?: string, zone?: string) {
  const client = useQueryClient();
  useEffect(() => {
    let away = false;
    const blur = () => { away = true; };
    const resume = () => {
      if (document.hidden) return;
      away = false;
      // The dashboard already replaces every query when the branch day rolls over.
      if (day && day !== storeDay(zone)) return;
      refreshMerchantReads(client);
    };
    const focus = () => { if (away) resume(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    window.addEventListener("pageshow", restore);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      window.removeEventListener("pageshow", restore);
    };
  }, [client, day, zone]);
}
