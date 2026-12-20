import type { Category } from "@/types";
import { categories, categoryColors, products } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const categoriesApi = {
  list: () => ok<Category[]>(categories.filter((c) => c.storeId === getCurrentStoreId()).sort((a, b) => a.sortOrder - b.sortOrder).map((c) => ({ ...c }))),
  listColors: () => ok<string[]>([...categoryColors]),
  create: (data: Omit<Category, "id" | "storeId">) => {
    const cat: Category = { ...data, id: uid("c"), storeId: getCurrentStoreId() };
    categories.push(cat);
    return ok(cat);
  },
  update: (id: string, patch: Partial<Category>) => {
    const c = categories.find(x => x.id === id && x.storeId === getCurrentStoreId());
    if (patch.active === false && products.some(p => p.storeId === getCurrentStoreId() && p.active && p.categoryId === id)) throw new Error("Move products");
    if (c) Object.assign(c, patch);
    return ok(c ? { ...c } : null);
  },
  remove: (id: string) => {
    const idx = categories.findIndex(x => x.id === id && x.storeId === getCurrentStoreId());
    const linked = products.filter(p => p.storeId === getCurrentStoreId() && p.categoryId === id);
    if (linked.some(p => p.active)) throw new Error("Move products");
    if (idx >= 0 && linked.length) categories[idx].active = false;
    else if (idx >= 0) categories.splice(idx, 1);
    return ok({ ok: true });
  },
};
