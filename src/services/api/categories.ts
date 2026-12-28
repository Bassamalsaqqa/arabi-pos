import type { Category } from "@/types";
import { categories, categoryColors, products } from "./mockData";
import { catalogAccess } from "./catalogAccess.mock";
import { ok, uid } from "./_utils";

export const categoriesApi = {
  list: () => {
    const { storeId } = catalogAccess();
    return ok<Category[]>(categories.filter(c => c.storeId === storeId).sort((a, b) => a.sortOrder - b.sortOrder).map(c => ({ ...c })));
  },
  listColors: () => ok<string[]>([...categoryColors]),
  create: (data: Omit<Category, "id" | "storeId">) => {
    const { storeId } = catalogAccess("catalog.write");
    const cat: Category = { ...data, id: uid("c"), storeId };
    categories.push(cat);
    return ok({ ...cat });
  },
  update: (id: string, patch: Partial<Category>) => {
    const { storeId } = catalogAccess("catalog.write");
    const c = categories.find(x => x.id === id && x.storeId === storeId);
    if (patch.active === false && products.some(p => p.storeId === storeId && p.active && p.categoryId === id)) throw new Error("Move products");
    if (c) Object.assign(c, patch, { id: c.id, storeId: c.storeId });
    return ok(c ? { ...c } : null);
  },
  remove: (id: string) => {
    const { storeId } = catalogAccess("catalog.write");
    const idx = categories.findIndex(x => x.id === id && x.storeId === storeId);
    const linked = products.filter(p => p.storeId === storeId && p.categoryId === id);
    if (linked.some(p => p.active)) throw new Error("Move products");
    if (idx >= 0 && linked.length) categories[idx].active = false;
    else if (idx >= 0) categories.splice(idx, 1);
    return ok({ ok: true });
  },
};
