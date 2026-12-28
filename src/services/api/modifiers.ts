import type { ModifierGroup, ModifierGroupInput, ModifierOption, Product } from "@/types";
import { allowedChoices, maximum, minimum } from "@/utils/modifierLimits";
import { readMoney } from "@/utils/numbers";
import { modifierGroups, products } from "./mockData";
import { catalogAccess } from "./catalogAccess.mock";
import { getCurrentStoreId, ok, uid } from "./_utils";

const current = (storeId: string) => modifierGroups.filter(group => group.storeId === storeId);
const snapshot = (g: ModifierGroup) => ({ ...g, options: g.options.map(option => ({ ...option })) });
function lookup(id: string) {
  const group = current(getCurrentStoreId()).find(item => item.id === id);
  if (!group) throw new Error("Modifier unavailable");
  return group;
}

function save(input: ModifierGroupInput, previous?: ModifierGroup) {
  const id = previous?.id ?? uid("mg");
  if (previous && previous.version !== input.version) throw new Error("Review latest choices");
  const options = (input.options ?? []).map(option => {
    if (!option.name.trim() || readMoney(String(option.priceDelta), true) == null ||
      (option.id && !previous?.options.some(item => item.id === option.id))) throw new Error("Check option");
    return { ...option, id: option.id ?? uid("mo"), groupId: id };
  });
  const next: ModifierGroup = { ...input, options, id, storeId: getCurrentStoreId(), version: uid("v") };
  if (options.length > 100 || new Set(options.map(o => o.id)).size !== options.length ||
    minimum(next) > options.length || minimum(next) > maximum(next)) throw new Error("Check selection limits");
  if (previous) Object.assign(previous, next);
  else modifierGroups.push(next);
  return snapshot(next);
}

type Choice = { groupId: string; optionId: string; priceDelta?: number; expectedDelta?: number };

export function selectedOptions(product: Product, choices: Choice[]) {
  const groups = product.modifierGroupIds.map(lookup);
  const unique = new Set(choices.map(choice => choice.optionId));
  if (unique.size !== choices.length || groups.some(g => !allowedChoices(g, choices.filter(c => c.groupId === g.id).length))) {
    throw new Error("Check modifier selections");
  }
  return choices.map(choice => {
    const option = groups.find(group => group.id === choice.groupId)?.options.find(o => o.id === choice.optionId);
    const expected = choice.expectedDelta ?? choice.priceDelta;
    if (!option || (expected != null && option.priceDelta !== expected)) throw new Error("Review modifier price");
    return { groupId: option.groupId, optionId: option.id, name: option.name, nameAr: option.nameAr, priceDelta: option.priceDelta };
  });
}

export const modifiersApi = {
  list: () => ok(current(catalogAccess().storeId).map(snapshot)),
  byIds: (ids: string[]) => ok(current(catalogAccess().storeId).filter(group => ids.includes(group.id)).map(snapshot)),
  createGroup: (data: ModifierGroupInput) => {
    catalogAccess("catalog.write");
    return ok(save(data));
  },
  updateGroup: (id: string, patch: Partial<ModifierGroupInput>) => {
    catalogAccess("catalog.write");
    const previous = lookup(id);
    return ok(save({ ...previous, ...patch }, previous));
  },
  removeGroup: (id: string) => {
    catalogAccess("catalog.write");
    const group = lookup(id);
    if (products.some(p => p.storeId === group.storeId && p.modifierGroupIds.includes(id))) throw new Error("Unlink products");
    modifierGroups.splice(modifierGroups.indexOf(group), 1);
    return ok({ ok: true });
  },
  addOption: (groupId: string, option: Omit<ModifierOption, "id" | "groupId">) => {
    catalogAccess("catalog.write");
    const group = lookup(groupId);
    const updated = save({ ...group, options: [...group.options, option] }, group);
    return ok(updated.options[updated.options.length - 1]);
  },
  removeOption: (groupId: string, optionId: string) => {
    catalogAccess("catalog.write");
    const group = lookup(groupId);
    save({ ...group, options: group.options.filter(o => o.id !== optionId) }, group);
    return ok({ ok: true });
  },
};
