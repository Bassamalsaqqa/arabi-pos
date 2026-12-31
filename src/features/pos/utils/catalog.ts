import { allowedChoices } from "@/utils/modifierLimits";
import type { ModifierGroup, OrderItemModifier, Product } from "@/types";
import { fitsUnit, toWesternDigits } from "@/utils/numbers";
import { searchKey } from "@/utils/searchKey";
import type { CartLine } from "../types";
import { cents } from "./cart";

export function buildCatalog(products: Product[]) {
  const codes = new Map<string, Product[]>();
  const byId = new Map<string, Product>();
  const search = new Map<string, string>();
  for (const product of products) {
    byId.set(product.id, product);
    search.set(product.id, searchKey([product.name, product.nameAr, product.barcode, product.sku].join(" ")));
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

export interface BarcodeScan {
  code: string;
  items: Product[];
  source: ReturnType<typeof buildCatalog>;
}

// Preserve the owners and variants seen at scan time, regardless of catalogue
// order. Stock and price are checked separately against the latest products.
export function currentScanItems(scan: BarcodeScan, catalog: BarcodeScan["source"]) {
  if (scan.source === catalog) return scan.items;
  const current = catalog.codes.get(scan.code.toLowerCase());
  if (current?.length !== scan.items.length) return;
  const unchanged = scan.items.every(item => current.some(next =>
    item.id === next.id && item.storeId === next.storeId && item.unit === next.unit &&
    item.name === next.name && item.nameAr === next.nameAr && item.sku === next.sku && item.barcode === next.barcode &&
    item.modifierGroupIds.length === next.modifierGroupIds.length &&
    item.modifierGroupIds.every(id => next.modifierGroupIds.includes(id))));
  return unchanged ? current : undefined;
}

// Stock is checked in thousandths, rounding each line before summing.
export function ticketUnits(lines: CartLine[]) {
  const totals = new Map<string, number>();
  for (const { product, quantity } of lines) {
    totals.set(product.id, (totals.get(product.id) ?? 0) + Math.round(quantity * 1000));
  }
  return totals;
}

function remainingQuantity(product: Product, units: number) {
  return (Math.round((product.stockQty ?? 0) * 1000) - units) / 1000;
}

export function availableQuantity(product: Product, lines: CartLine[], replacingKey?: string) {
  if (!product.trackStock) return undefined;
  const units = lines.reduce((sum, line) => line.key !== replacingKey && line.product.id === product.id
    ? sum + Math.round(line.quantity * 1000) : sum, 0);
  return remainingQuantity(product, units);
}

export function lineAvailable(product: Product | undefined, ticket: ReadonlyMap<string, number>, adding = 0) {
  if (!product?.active || product.soldOut) return false;
  if (!product.trackStock) return true;
  return product.stockQty != null && remainingQuantity(product, ticket.get(product.id) ?? 0) >= Math.round(adding * 1000) / 1000;
}

export function reviewLine(line: CartLine, product: Product | undefined, units: ReadonlyMap<string, number>) {
  if (!product || !fitsUnit(line.quantity, product.unit) || !lineAvailable(product, units)) return "unavailable";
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
