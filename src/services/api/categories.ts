import type { Category } from "@/types";
import { categories, categoryColors } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const categoriesApi = {
  list: () => ok<Category[]>(categories.filter((c) => c.storeId === getCurrentStoreId()).map((c) => ({ ...c }))),
  listColors: () => ok<string[]>([...categoryColors]),
  create: (data: Omit<Category, "id" | "storeId">) => {
    const cat: Category = { ...data, id: uid("c"), storeId: getCurrentStoreId() };
    categories.push(cat);
    return ok(cat);
  },
  update: (id: string, patch: Partial<Category>) => {
    const c = categories.find((x) => x.id === id);
    if (c) Object.assign(c, patch);
    return ok(c ? { ...c } : null);
  },
  remove: (id: string) => {
    const idx = categories.findIndex((x) => x.id === id);
    if (idx >= 0) categories.splice(idx, 1);
    return ok({ ok: true });
  },
};
