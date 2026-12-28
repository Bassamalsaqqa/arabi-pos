import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { draftNeedsQuote } from "@/utils/purchases";

export function usePurchaseCatalog(enabled = true) {
  const catalog = useQuery({
    queryKey: ["products", "purchase-orders"], queryFn: () => api.products.list({ active: "active" }),
    staleTime: 0, enabled,
  });
  const byId = useMemo(() => new Map(catalog.data?.map(product => [product.id, product])), [catalog.data]);
  // A prior net batch cannot supply a two-decimal quote, even via an older order.
  function costText(productId: string, entered?: string, estimate?: number) {
    if (entered !== undefined) return entered;
    const product = byId.get(productId);
    return !product || draftNeedsQuote(product, estimate) ? "" : estimate?.toFixed(2) ?? "";
  }
  return { catalog, products: catalog.data ?? [], byId, costText };
}
