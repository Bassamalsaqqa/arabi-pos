import type { Category, Product } from "@/types";
import type { CatalogImportRow } from "@/services/api/products";
import { moneyText, quantityText, toWesternDigits } from "@/utils/numbers";

export const catalogColumns = {
  name: ["الاسم", "Name"], nameAr: ["الاسم بالعربية", "Arabic name"], category: ["الفئة", "Category"],
  price: ["سعر البيع", "Price"], cost: ["التكلفة", "Cost"], sku: ["رمز الصنف", "SKU"], barcode: ["الباركود", "Barcode"],
  active: ["نشط", "Active"], soldOut: ["نفد", "Sold out"], trackStock: ["تتبع المخزون", "Track stock"],
  openingQty: ["الكمية الافتتاحية", "Opening quantity"], lowStockThreshold: ["حد التنبيه", "Low stock threshold"],
  unit: ["الوحدة", "Unit"], productType: ["نوع المنتج", "Product type"],
  costAmount: ["إجمالي التكلفة", "Total cost"], costQuantity: ["كمية الشراء", "Purchase quantity"],
} as const;
export type CatalogField = keyof typeof catalogColumns;
export const fields = Object.keys(catalogColumns) as CatalogField[];
export type Mapping = Array<CatalogField | "">;

export function escapeCell(value: unknown, identifier = false) {
  let text = String(value ?? "");
  if (identifier) text = toWesternDigits(text);
  // A spreadsheet may evaluate user text or drop leading zeros in code columns.
  if (/^\s*[=+\-@'\t\r]/.test(text) || (identifier && /^(?:0\d+|\d{15,}|\d+e[+-]?\d+)$/i.test(text))) text = "'" + text;
  return /[",\r\n;]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function productsToCsv(products: Product[], categories: Category[]): string {
  const names = new Map(categories.map(c => [c.id, c.name]));
  const headers = fields.filter(field => field !== "openingQty");
  const lines = products.map(product => {
    // A reader that ignores the new columns must never see a rounded estimate as a unit cost.
    const basis = product.costBasis;
    const values = {
      ...product, category: names.get(product.categoryId), price: product.price.toFixed(2),
      cost: basis ? "" : product.cost?.toFixed(2), costAmount: basis?.amount.toFixed(2), costQuantity: basis?.quantity,
    };
    return headers.map(field => escapeCell(values[field], field === "barcode" || field === "sku")).join(",");
  });
  return "\uFEFF" + [headers.join(","), ...lines].join("\r\n");
}

export function catalogExample(category: string): string {
  const headings = fields.map(field => catalogColumns[field].join(" / "));
  const sample = ["Water", "مياه", category, "3.00", "1.05", "W-01", "'00001234", "yes", "no", "yes", "12", "3", "piece", "retail_item", "", ""];
  return "\uFEFF" + headings.join(",") + "\r\n" + sample.map((value, i) => i === 6 ? value : escapeCell(value)).join(",");
}

export function decodeCatalog(bytes: Uint8Array) {
  if (bytes.byteLength > 4 * 1024 * 1024) throw new Error("too_large");
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? "UTF-16LE"
    : bytes[0] === 254 && bytes[1] === 255 ? "UTF-16BE" : "UTF-8";
  try {
    return { encoding, text: new TextDecoder(encoding, { fatal: true }).decode(bytes) };
  } catch {
    if (encoding !== "UTF-8") throw new Error("encoding");
    return { encoding: "Windows-1256", text: new TextDecoder("windows-1256", { fatal: true }).decode(bytes) };
  }
}

function column(header: string): CatalogField | "" {
  const value = header.trim().toLowerCase();
  return fields.find(key => [key, ...catalogColumns[key], catalogColumns[key].join(" / ")].some(label => label.toLowerCase() === value)) ??
    ({ "التصنيف": "category", "السعر": "price", "اسم المنتج": "name", "باركود": "barcode", "سعر التكلفة": "cost" } as Record<string, CatalogField>)[value] ?? "";
}

export function inspectCsv(source: string) {
  const text = source.replace(/^\uFEFF/, "");
  if (text.includes("\0") || text.includes("\uFFFD")) throw new Error("encoding");
  const header = text.split(/[\r\n]/, 1)[0].replace(/"(?:[^"]|"")*"/g, "");
  const delimiter = [",", ";", "\t"].sort((a, b) => header.split(b).length - header.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i] ?? "\n";
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
      continue;
    }
    if (char === delimiter || char === "\n" || char === "\r") {
      row.push(cell.trim());
      if (row.length > 80) throw new Error("too_many_columns");
      cell = "";
      closed = false;
      if (char === delimiter) continue;
      if (char === "\r" && text[i + 1] === "\n") i++;
      if (row.some(Boolean)) {
        if (rows.length && row.length !== rows[0].length) throw new Error("width:" + (rows.length + 1));
        if (rows.length > 1000) throw new Error("too_many");
        rows.push(row);
      }
      row = [];
    } else if (char === '"' && !cell && !closed) quoted = true;
    else if (char === '"' || (closed && char !== " ")) throw new Error("invalid_csv");
    else cell += char;
  }
  if (quoted || rows.length < 2) throw new Error("invalid_csv");
  const headers = rows.shift()!;
  if (headers.some(h => !h) || new Set(headers.map(h => h.toLowerCase())).size !== headers.length) throw new Error("duplicate");
  return { delimiter, headers, rows, mapping: headers.map(column) };
}

export type CatalogSheet = ReturnType<typeof inspectCsv>;

export function mapCatalogRows(sheet: CatalogSheet, mapping: Mapping = sheet.mapping): CatalogImportRow[] {
  const mapped = mapping.filter(Boolean);
  if (new Set(mapped).size !== mapped.length) throw new Error("duplicate");
  if (!mapping.includes("price") || !mapping.includes("category") || !mapping.includes("name")) throw new Error("missing_headers");
  return sheet.rows.map(values => {
    const row: CatalogImportRow = {};
    mapping.forEach((field, i) => {
      if (!field) return;
      const value = values[i];
      if (field === "barcode" || field === "sku") {
        row[field] = toWesternDigits(value.replace(/^'(?=.)/, "").replace(/^="(\d+)"$/, "$1"));
      } else if (["costQuantity", "openingQty", "lowStockThreshold"].includes(field)) {
        row[field] = quantityText(value);
      } else if (["price", "cost", "costAmount"].includes(field)) {
        row[field] = moneyText(value);
      } else {
        row[field] = value.replace(/^'(?=[=+\-@'])/, "");
      }
    });
    return row;
  });
}

export const parseCatalogCsv = (source: string) => mapCatalogRows(inspectCsv(source));

export function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
