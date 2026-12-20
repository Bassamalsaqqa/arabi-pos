import { allowedChoices } from "@/utils/modifierLimits";
import type { ModifierGroup, OrderItemModifier, Product } from "@/types";
import { fitsUnit, toWesternDigits } from "@/utils/numbers";
import type { CartLine } from "../types";
import { cents } from "./cart";

export function normalizeSearch(value: string) {
  return toWesternDigits(value).trim().toLowerCase().replace(/\u0640|[\u064b-\u065f]/g, "").replace(/[إأآ]/g, "ا");
}

export function buildCatalog(products: Product[]) {
  const codes = new Map<string, Product[]>();
  const byId = new Map<string, Product>();
  const search = new Map<string, string>();
  for (const product of products) {
    byId.set(product.id, product);
    search.set(product.id, normalizeSearch([product.name, product.nameAr, product.barcode, product.sku].join(" ")));
    for (const code of [product.sku, product.barcode]) {
      if (!code?.trim()) continue;
      const key = toWesternDigits(code).trim().toLowerCase();
      const matches = codes.get(key);
      if (!matches) codes.set(key, [product]);
      else if (!matches.some(p => p.id === product.id)) matches.push(product);
    }
  }
  return { codes, byId, search };
}

export function lineAvailable(product: Product | undefined, lines: CartLine[], adding = 0) {
  if (!product?.active || product.soldOut) return false;
  const units = lines.reduce((sum, line) => line.product.id === product.id ? sum + Math.round(line.quantity * 1000) : sum, 0);
  return !product.trackStock || (product.stockQty != null && Math.round(product.stockQty * 1000) >= units + Math.round(adding * 1000));
}

export function reviewLine(line: CartLine, product: Product | undefined, lines: CartLine[]) {
  if (!product || !fitsUnit(line.quantity, product.unit) || !lineAvailable(product, lines)) return "unavailable";
  if (cents(line.product.price) !== cents(product.price)) return "price";
  return null;
}

// A stored line may predate an entire group. Validate every current group,
// then propose price changes only for valid, distinct options on this product.
export function reviewModifiers(line: CartLine, product: Product, groups: ModifierGroup[]) {
  const selected = line.modifiers;
  if (!product.modifierGroupIds.length) return selected.length ? null : [];
  const linked = product.modifierGroupIds.map(id => groups.find(group => group.id === id));
  if (linked.some(group => !group || !allowedChoices(group, selected.filter(m => m.groupId === group.id).length))) return null;
  const seen = new Set<string>();
  const updated: OrderItemModifier[] = [];
  for (const mod of selected) {
    const option = linked.find(group => group?.id === mod.groupId)?.options.find(o => o.id === mod.optionId);
    if (!option || seen.has(mod.optionId)) return null;
    seen.add(mod.optionId);
    updated.push({ ...mod, priceDelta: option.priceDelta, name: option.name, nameAr: option.nameAr });
  }
  return updated;
}
