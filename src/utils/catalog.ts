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

export function catalogDescription(item: LocalizedCatalogText, locale: StoreLocale): string | undefined {
  const value = locale === "ar" ? item.descriptionAr || item.description : item.description || item.descriptionAr;
  return value?.trim() || undefined;
}
