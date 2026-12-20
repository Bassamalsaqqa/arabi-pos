import type { StoreLocale } from "@/types";

export interface LocalizedCatalogText {
  name: string;
  nameAr?: string;
  description?: string;
  descriptionAr?: string;
}

export function catalogName(item: LocalizedCatalogText, locale: StoreLocale): string {
  return locale === "ar" && item.nameAr?.trim() ? item.nameAr : item.name;
}

type Codes = { sku?: string; barcode?: string };

export function stockCodes(item?: Codes) {
  return [item?.sku, item?.barcode !== item?.sku && item?.barcode].filter(Boolean).join(" · ");
}

export function stockLabel(name: string, item?: Codes) {
  return [name, stockCodes(item)].filter(Boolean).join(" · ");
}

export function catalogDescription(item: LocalizedCatalogText, locale: StoreLocale): string | undefined {
  const value = locale === "ar" ? item.descriptionAr || item.description : item.description || item.descriptionAr;
  return value?.trim() || undefined;
}

export function categoryColor(color?: string | null) {
  if (color && /^#[0-9a-f]{6}$/i.test(color)) return color;
  if (color && /^\d{1,3} \d{1,3}% \d{1,3}%$/.test(color)) return "hsl(" + color + ")";
  return "hsl(var(--primary))";
}

export function catalogImage(value?: string | null) {
  const path = value?.trim();
  if (!path || /[\\\s]/.test(path)) return;
  if (/^\/[^/]/.test(path)) return path;
  try {
    const url = new URL(path);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    return;
  }
}

export function nameDraft(item: LocalizedCatalogText | undefined, locale: StoreLocale) {
  const primary = item ? catalogName(item, locale) : "";
  const english = item?.name ?? "";
  const secondary = locale === "en" ? item?.nameAr ?? "" :
    primary === english && /[\u0600-\u06ff]/.test(primary) ? "" : english;
  return { primary, secondary };
}

export function localizedFields(draft: ReturnType<typeof nameDraft>, locale: StoreLocale) {
  const name = (locale === "ar" && draft.secondary.trim()) || draft.primary.trim();
  const nameAr = (locale === "ar" ? draft.primary : draft.secondary).trim();
  return { name, nameAr };
}
