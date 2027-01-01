import { editProduct } from "./costs.mock";
import { ApiError } from "@/services/http";
import type { Product, ProductType, ProductUnit } from "@/types";
import { fitsUnit, moneyText, quantityText, readMoney, readQuantity, toWesternDigits } from "@/utils/numbers";
import { minor, qtyUnits } from "@/utils/purchases";
import { prorate } from "@/features/pos/utils/refundPreview";
import type { CatalogImportPreview, CatalogImportRow, ImportPolicy } from "./products";
import { categories, products } from "./mockData";
import { getCurrentStoreId, uid } from "./_utils";
import { catalogAccess } from "./catalogAccess.mock";
import { recordStock } from "./stock.mock";

export const codeKey = (text?: string) => toWesternDigits(text ?? "").trim().toLowerCase();
export const matchesCode = (p: Product, code: string) => !!codeKey(code) && [p.sku, p.barcode].some(text => codeKey(text) === codeKey(code));

// Unlike unfinished edits, CSV numbers must have digits on both sides of a decimal point.
function csvNumber(value: string | number | undefined, quantity = false) {
  const text = (quantity ? quantityText : moneyText)(String(value ?? ""));
  if (text.startsWith(".") || text.endsWith(".")) return null;
  return quantity ? readQuantity(text) : readMoney(text);
}

export function previewCatalog(rows: CatalogImportRow[], policy: ImportPolicy): CatalogImportPreview {
  catalogAccess("catalog.write");
  if (!rows.length || rows.length > 1000) throw new Error("Invalid row count");
  const storeId = getCurrentStoreId();
  const available = products.filter(p => p.storeId === storeId);
  const seen = new Set<string>();
  const targets = new Set<string>();
  const names = new Set(available.map(p => p.categoryId + "/" + p.name.toLowerCase()));
  const summary = { create: 0, update: 0, invalid: 0, total: rows.length };
  const inspected: CatalogImportPreview["rows"] = rows.map((raw, index) => {
    const errors: string[] = [];
    const name = raw.name?.trim() ?? "";
    if (!name || name.length > 160 || (raw.nameAr?.length ?? 0) > 160) errors.push("name_required");
    const categoryName = raw.category?.trim().toLowerCase();
    const found = categories.filter(c => c.storeId === storeId && c.active && categoryName &&
      [c.name, c.nameAr].some(label => label?.toLowerCase() === categoryName));
    if (found.length !== 1) errors.push(found.length ? "category_ambiguous" : "category_not_found");
    const data: Partial<Product> & { openingQty?: number } = { name, categoryId: found[0]?.id };
    if (raw.nameAr) data.nameAr = raw.nameAr;
    const codes = new Set<string>();
    for (const field of ["sku", "barcode"] as const) {
      const code = raw[field]?.trim();
      if (!code) continue;
      data[field] = toWesternDigits(code);
      if (code.length > 80) errors.push("code_invalid");
      if (seen.has(codeKey(code))) errors.push("code_duplicate_in_file");
      codes.add(codeKey(code));
    }
    codes.forEach(key => seen.add(key));
    const matches = available.filter(p => Array.from(codes).some(code => matchesCode(p, code)));
    if (matches.length > 1) errors.push("codes_match_different_products");
    const previous = matches[0];
    if (previous) {
      if (!previous.active) errors.push("archived_product");
      if (policy !== "update") errors.push("existing_product");
      if (targets.has(previous.id)) errors.push("duplicate_target");
      targets.add(previous.id);
    } else if (!codes.size) {
      const key = data.categoryId + "/" + name.toLowerCase();
      if (names.has(key)) errors.push("name_needs_code");
      names.add(key);
    }
    for (const field of ["active", "soldOut", "trackStock"] as const) {
      const text = codeKey(String(raw[field] ?? ""));
      if (!text) continue;
      if (["true", "1", "yes", "y", "نعم"].includes(text)) data[field] = true;
      else if (["false", "0", "no", "n", "لا"].includes(text)) data[field] = false;
      else errors.push("boolean_invalid");
    }
    if (raw.unit) {
      if (!["piece", "box", "kg", "liter"].includes(raw.unit)) errors.push("unit_invalid");
      else data.unit = raw.unit as ProductUnit;
    }
    if (raw.productType) {
      if (!["retail_item", "prepared_item", "service"].includes(raw.productType)) errors.push("productType_invalid");
      else data.productType = raw.productType as ProductType;
    }
    for (const field of ["price", "cost", "openingQty", "lowStockThreshold"] as const) {
      const text = String(raw[field] ?? "");
      if (!text && field !== "price") continue;
      const quantity = field === "openingQty" || field === "lowStockThreshold";
      const value = csvNumber(text, quantity);
      if (value == null || (quantity && !fitsUnit(value, data.unit ?? previous?.unit))) errors.push(field + "_invalid");
      else data[field] = value;
    }
    if (String(raw.costAmount ?? "").trim() || String(raw.costQuantity ?? "").trim()) {
      const amount = csvNumber(raw.costAmount);
      const quantity = csvNumber(raw.costQuantity, true);
      const cents = amount && quantity ? prorate(minor(amount), 1000, qtyUnits(quantity)) : null;
      if (String(raw.cost ?? "").trim() || !amount || !quantity || !fitsUnit(quantity, data.unit ?? previous?.unit)
        || cents == null || cents >= 1e12) errors.push("cost_basis_invalid");
      else if (previous && (previous.costBasis?.amount !== amount || previous.costBasis.quantity !== quantity)) {
        errors.push("cost_basis_conflict");
      } else {
        data.cost = cents / 100;
        if ((minor(amount) * 1000) % qtyUnits(quantity)) data.costBasis = { amount, quantity };
      }
    }
    if (previous && data.openingQty != null) errors.push("opening_existing");
    if (data.openingQty && (!data.trackStock || data.active === false)) errors.push("opening_tracking");
    if (previous && (data.active === false || (data.unit && data.unit !== previous.unit) ||
      (data.trackStock != null && data.trackStock !== !!previous.trackStock))) errors.push("edit_tracking_separately");
    const action = errors.length ? "invalid" : previous ? "update" : "create";
    summary[action]++;
    return { row: index + 2, action, data, productId: previous?.id, previous: previous && { ...previous }, errors };
  });
  return { previewId: JSON.stringify([storeId, policy, inspected]), summary, rows: inspected };
}

export function applyCatalog(rows: CatalogImportRow[], policy: ImportPolicy, previewId: string) {
  const preview = previewCatalog(rows, policy);
  if (preview.previewId !== previewId) {
    const message = "The catalog changed. Preview these rows again.";
    throw new ApiError(422, "validation_failed", message, { previewId: [message] });
  }
  if (preview.summary.invalid) throw new Error("Invalid rows");
  const staged = preview.rows.map(({ data, productId }) => {
    const { openingQty = 0, ...fields } = data;
    const existing = products.find(p => p.id === productId && p.storeId === getCurrentStoreId());
    const product: Product = existing ? editProduct(existing, fields) : {
      id: uid("p"), storeId: getCurrentStoreId(), active: true, categoryId: fields.categoryId!, name: fields.name!,
      price: fields.price!, stockQty: 0, modifierGroupIds: [], unit: "piece", ...fields,
    };
    return { existing, product, openingQty };
  });
  if (staged.some(s => s.openingQty)) catalogAccess("inventory.adjust");
  recordStock(staged.filter(s => s.openingQty).map(s => ({
    product: s.product, delta: s.openingQty, reason: "correction",
  })), "catalog_import", uid("batch"));
  for (const row of staged) {
    if (row.existing) Object.assign(row.existing, row.product);
    else products.push(row.product);
  }
  return { products: staged.map(s => ({ ...s.product })), summary: preview.summary };
}
