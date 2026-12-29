import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { Subscription } from "@/types";

export const policyQuery = { queryKey: ["admin", "policy"], queryFn: api.admin.getSecuritySettings, staleTime: 0, retry: false } as const;
export const plansQuery = { queryKey: ["admin", "plans"], queryFn: api.platform.listPlans, staleTime: 0, retry: false } as const;
export const companiesQuery = { queryKey: ["admin", "tenants"], queryFn: api.admin.listTenants, staleTime: 0, retry: false } as const;

export const companyQuery = (id: string) => ({
  queryKey: ["admin", "company", id], queryFn: () => api.admin.company(id), staleTime: 0, retry: false,
});

export const invoiceQuery = (id: string) => ({
  queryKey: ["admin", "invoice", id], queryFn: () => api.platform.invoice(id), staleTime: 0, retry: false,
});

// An open admin screen can cross a deadline. Recheck with the server, which also
// knows whether a grace period, extension or lock changes the result.
export function nextAccessCheck(rows: Pick<Subscription, "access">[], elapsed: number) {
  let next = Infinity;
  for (const { access } of rows) {
    const end = access.mode === "grace" ? access.graceEndsAt : access.endsAt;
    if (access.mode === "restricted" || !end) continue;
    const duration = Date.parse(end) - Date.parse(access.serverTime);
    if (duration > 0) next = Math.min(next, duration);
  }
  return Number.isFinite(next) ? Math.min(86_400_000, Math.max(1000, next - elapsed)) : false;
}

export const subscriptionsQuery = queryOptions({
  queryKey: ["admin", "subscriptions"], queryFn: api.platform.listSubscriptions, staleTime: 0, retry: false,
  refetchOnWindowFocus: true,
  refetchInterval: ({ state }) => state.status === "success" && nextAccessCheck(state.data ?? [], Date.now() - state.dataUpdatedAt),
});
export const subscriptionQuery = (id: string) => queryOptions({
  queryKey: ["admin", "subscription", id], queryFn: () => api.platform.getSubscriptionByTenant(id), staleTime: 0, retry: false,
  refetchOnWindowFocus: true,
  refetchInterval: ({ state }) => state.status === "success" && !!state.data && nextAccessCheck([state.data], Date.now() - state.dataUpdatedAt),
});

export function useAdminWrite<T>(submit: () => Promise<T>, saved?: (result: T) => void, retry: "snapshot" | "stored" = "snapshot") {
  const network = useNetworkStatus();
  const client = useQueryClient();
  const write = useMutation({
    gcTime: 0,
    mutationFn: async (attempt: () => Promise<T>) => {
      if (network.status === "offline") await network.retry();
      return attempt();
    },
    onSuccess: async data => {
      saved?.(data);
      await client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
  // The committed write might have lost its reply. Replay the exact reviewed snapshot,
  // even if a background refresh has since changed rates, terms or form validation.
  const interrupted = write.isError && (write.error instanceof ApiError
    ? [0, 408].includes(write.error.status) || write.error.status >= 500
    : !("field" in write.error));
  // For durable commands the current submit function references the stored key and payload.
  const mutate = () => {
    if (!write.isPending) write.mutate(retry === "snapshot" && interrupted && write.variables ? write.variables : submit);
  };
  return { ...write, interrupted, mutate };
}
