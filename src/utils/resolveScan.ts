import { toWesternDigits } from "./digits";

type CodedItem = { sku?: string; barcode?: string };

// Codes are identifiers. Keep leading zeroes and punctuation, including in Code 128.
export const codeKey = (text?: string) => toWesternDigits(text ?? "").trim().toLowerCase();

function hasCode(item: CodedItem, key: string) {
  return key !== "" && (codeKey(item.barcode) === key || codeKey(item.sku) === key);
}

export const matchesCode = (item: CodedItem, raw: string) => hasCode(item, codeKey(raw));

// Resolve ownership before the caller decides if a matching item is available.
// A barcode and SKU on one row are one match. Different rows require review.
export function resolveScan<T extends CodedItem>(items: readonly T[], raw: string): T | "ambiguous" | undefined {
  const key = codeKey(raw);
  if (!key) return;
  let found: T | undefined;
  for (const item of items) {
    if (!hasCode(item, key)) continue;
    if (found) return "ambiguous";
    found = item;
  }
  return found;
}
