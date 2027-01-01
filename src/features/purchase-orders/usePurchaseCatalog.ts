import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/app/AuthProvider";
import { api } from "@/services/api";
import type { Product } from "@/types";
import { draftNeedsQuote } from "@/utils/purchases";

export function usePurchaseCatalog(enabled = true) {
  const { selectedStore } = useAuth();
  const client = useQueryClient();
  const queryKey = ["products", "purchase-orders", selectedStore?.id];
  const catalog = useQuery({
    // Include inactive code owners to distinguish them from unregistered products.
    queryKey, queryFn: () => api.products.list({ active: "all" }), staleTime: 0, enabled,
  });
  const byId = useMemo(() => new Map(catalog.data?.filter(product => product.active).map(product => [product.id, product])), [catalog.data]);
  function remember(product: Product) {
    client.setQueryData<Product[]>(queryKey, current => current && [...current.filter(p => p.id !== product.id), product]);
  }
  // A prior net batch cannot supply a two-decimal quote, even via an older order.
  function costText(productId: string, entered?: string, estimate?: number) {
    if (entered !== undefined) return entered;
    const product = byId.get(productId);
    return !product || draftNeedsQuote(product, estimate) ? "" : estimate?.toFixed(2) ?? "";
  }
  return { catalog, products: catalog.data ?? [], byId, costText, remember };
}
