import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useStore } from "@/app/StoreProvider";

export function useTicketCustomer(id?: string) {
  const { store } = useStore();
  return useQuery({
    queryKey: ["customers", "ticket", store?.id, id],
    queryFn: async () => (await api.customerDebts.listCustomers({ picker: true, id }))[0] ?? null,
    enabled: !!id && !!store?.id,
    staleTime: 0, refetchOnWindowFocus: "always",
  });
}
