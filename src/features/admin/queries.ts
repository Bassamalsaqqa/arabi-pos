import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { api } from "@/services/api";

export const policyQuery = { queryKey: ["admin", "policy"], queryFn: api.admin.getSecuritySettings, staleTime: 0, retry: false } as const;
export const plansQuery = { queryKey: ["admin", "plans"], queryFn: api.platform.listPlans, staleTime: 0, retry: false } as const;
export const companiesQuery = { queryKey: ["admin", "tenants"], queryFn: api.admin.listTenants, staleTime: 0, retry: false } as const;

export function useAdminWrite<T>(submit: () => Promise<T>, saved?: (result: T) => void) {
  const network = useNetworkStatus();
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      return submit();
    },
    onSuccess: async data => {
      saved?.(data);
      await client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}
