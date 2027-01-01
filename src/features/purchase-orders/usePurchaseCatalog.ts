import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/app/AuthProvider";
import { api } from "@/services/api";
import type { Product, PurchaseOrderItem } from "@/types";
import { codeKey } from "@/utils/resolveScan";
import { draftNeedsQuote } from "@/utils/purchases";

export function usePurchaseCatalog(enabled = true, items?: PurchaseOrderItem[]) {
  const { selectedStore } = useAuth();
  const client = useQueryClient();
  const queryKey = ["products", "purchase-orders", selectedStore?.id];
  const catalog = useQuery({
    // Include inactive code owners to distinguish them from unregistered products.
    queryKey, queryFn: () => api.products.list({ active: "all" }), staleTime: 0, enabled,
  });
  const byId = useMemo(() => new Map(catalog.data?.filter(product => product.active).map(product => [product.id, product])), [catalog.data]);
  // Resolve duplicate owners once per catalog refresh, including inactive products.
  const owners = useMemo(() => {
    const index = new Map<string, string | null>();
    for (const product of catalog.data ?? []) {
      for (const key of new Set([codeKey(product.barcode), codeKey(product.sku)])) {
        if (key) index.set(key, index.has(key) ? null : product.id);
      }
    }
    // A code originally identifying a different order line cannot silently
    // move to a new one, even when the live catalog now has a unique owner.
    for (const item of items ?? []) {
      for (const key of [codeKey(item.barcode), codeKey(item.sku)]) {
        if (key && index.get(key) !== item.productId) index.set(key, null);
      }
    }
    return index;
  }, [catalog.data, items]);
  function ownsCodes(id: string, codes?: string[]) {
    return !codes?.some(code => owners.get(codeKey(code)) !== id);
  }
  function remember(product: Product) {
    client.setQueryData<Product[]>(queryKey, current => current && [...current.filter(p => p.id !== product.id), product]);
  }
  // A prior net batch cannot supply a two-decimal quote, even via an older order.
  function costText(productId: string, entered?: string, estimate?: number) {
    if (entered !== undefined) return entered;
    const product = byId.get(productId);
    return !product || draftNeedsQuote(product, estimate) ? "" : estimate?.toFixed(2) ?? "";
  }
  return { catalog, products: catalog.data ?? [], byId, costText, remember, ownsCodes };
}
