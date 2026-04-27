import type { ModifierGroup, ModifierOption } from "@/types";
import { modifierGroups } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const modifiersApi = {
  list: () => ok<ModifierGroup[]>(modifierGroups.filter((g) => g.storeId === getCurrentStoreId()).map((g) => ({ ...g, options: g.options.map((o) => ({ ...o })) }))),
  byIds: (ids: string[]) => ok<ModifierGroup[]>(modifierGroups.filter((g) => ids.includes(g.id)).map((g) => ({ ...g, options: g.options.map((o) => ({ ...o })) }))),
  createGroup: (data: Omit<ModifierGroup, "id" | "storeId" | "options"> & { options?: Omit<ModifierOption, "id" | "groupId">[] }) => {
    const id = uid("mg");
    const g: ModifierGroup = {
      id, storeId: getCurrentStoreId(),
      name: data.name, selectionType: data.selectionType, required: data.required,
      minSelect: data.minSelect, maxSelect: data.maxSelect,
      options: (data.options ?? []).map((o) => ({ id: uid("mo"), groupId: id, name: o.name, priceDelta: o.priceDelta })),
    };
    modifierGroups.push(g);
    return ok(g);
  },
  updateGroup: (id: string, patch: Partial<ModifierGroup>) => {
    const g = modifierGroups.find((x) => x.id === id);
    if (g) Object.assign(g, patch);
    return ok(g ? { ...g } : null);
  },
  removeGroup: (id: string) => {
    const idx = modifierGroups.findIndex((x) => x.id === id);
    if (idx >= 0) modifierGroups.splice(idx, 1);
    return ok({ ok: true });
  },
  addOption: (groupId: string, opt: Omit<ModifierOption, "id" | "groupId">) => {
    const g = modifierGroups.find((x) => x.id === groupId);
    if (!g) return ok(null);
    const o: ModifierOption = { id: uid("mo"), groupId, ...opt };
    g.options.push(o);
    return ok(o);
  },
  removeOption: (groupId: string, optionId: string) => {
    const g = modifierGroups.find((x) => x.id === groupId);
    if (g) g.options = g.options.filter((o) => o.id !== optionId);
    return ok({ ok: true });
  },
};
