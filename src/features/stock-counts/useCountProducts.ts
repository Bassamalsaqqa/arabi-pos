import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";

// A code can also belong to a product outside this worksheet, even an archived one.
export function useCountProducts(storeId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["products", "stock-counts", storeId, "all"],
    queryFn: () => api.products.list({ active: "all", till: true }),
    enabled,
  });
}
