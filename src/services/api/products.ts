import type { Product } from "@/types";
import { products } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const productsApi = {
  list: (params?: { categoryId?: string; search?: string }) => {
    let arr = products.filter((p) => p.storeId === getCurrentStoreId());
    if (params?.categoryId) arr = arr.filter((p) => p.categoryId === params.categoryId);
    if (params?.search) {
      const q = params.search.trim().toLowerCase();
      arr = arr.filter((p) => p.name.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q));
    }
    return ok(arr.map((p) => ({ ...p })));
  },
  create: (data: Omit<Product, "id" | "storeId">) => {
    const p: Product = { ...data, id: uid("p"), storeId: getCurrentStoreId() };
    products.push(p);
    return ok(p);
  },
  update: (id: string, patch: Partial<Product>) => {
    const p = products.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    return ok(p ? { ...p } : null);
  },
  remove: (id: string) => {
    const idx = products.findIndex((x) => x.id === id);
    if (idx >= 0) products.splice(idx, 1);
    return ok({ ok: true });
  },
};
