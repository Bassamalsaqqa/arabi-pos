import type { Category, Product } from "@/types";
import type { CatalogImportRow } from "@/services/api/products";
import { toWesternDigits } from "@/utils/numbers";

const HEADERS = ["name", "category", "price", "cost", "sku", "barcode", "active", "soldOut", "trackStock", "lowStockThreshold", "unit", "productType"] as const;

function escapeCell(value: unknown): string {
  const text = toWesternDigits(value == null ? "" : String(value));
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function productsToCsv(products: Product[], categories: Category[]): string {
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const rows = products.map((product) => [
    product.name, categoryNames.get(product.categoryId) ?? "", product.price, product.cost ?? "",
    product.sku ?? "", product.barcode ?? "", product.active, product.soldOut ?? false,
    product.trackStock ?? false, product.lowStockThreshold ?? 5, product.unit ?? "piece",
    product.productType ?? "retail_item",
  ]);
  return `\uFEFF${[HEADERS, ...rows].map((row) => row.map(escapeCell).join(",")).join("\r\n")}`;
}

export function parseCatalogCsv(source: string): CatalogImportRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const text = source.replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  if (quoted || rows.length < 2) throw new Error("invalid_csv");
  const headers = rows[0].map((header) => header.trim());
  const missing = ["name", "category", "price"].filter((header) => !headers.includes(header));
  if (missing.length) throw new Error(`missing_headers:${missing.join(",")}`);
  return rows.slice(1).map((values) => Object.fromEntries(headers.map((header, index) => [header, toWesternDigits(values[index] ?? "")])) as CatalogImportRow);
}

export function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
