import { allowedChoices } from "../../src/utils/modifierLimits";
export type MenuLocale = "ar" | "en";

export function createMenuLineId(): string {
  if (typeof crypto !== "undefined") {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
    if (typeof crypto.getRandomValues === "function") {
      return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function formatMenuNumber(value: number, locale: MenuLocale, currency?: string): string {
  return new Intl.NumberFormat(`${locale}-u-nu-latn`, currency
    ? { style: "currency", currency, numberingSystem: "latn", minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : { numberingSystem: "latn" }).format(value);
}

export function localizedName(item: { name: string; nameAr?: string }, locale: MenuLocale): string {
  return locale === "ar" ? item.nameAr || item.name : item.name;
}

export function safeTableCode(value: string | null): string | undefined {
  return value?.replace(/[^A-Za-z0-9-]/g, "").slice(0, 20) || undefined;
}

export function cappedWhatsAppUrl(phone: string, message: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "").slice(0, 15)}?text=${encodeURIComponent(message.slice(0, 3500))}`;
}

export function modifierSelectionsValid(
  groups: Array<{ key: string; required: boolean; minSelect?: number; maxSelect?: number; selectionType?: 'single' | 'multiple' }>,
  selected: Record<string, unknown[]>,
): boolean {
  return groups.every(group => allowedChoices(group, selected[group.key]?.length ?? 0));
}

export function setMenuDocumentMetadata(input: { title: string; description: string; slug: string; themeColor: string }): void {
  document.title = input.title;
  document.querySelector('meta[name="description"]')?.setAttribute("content", input.description);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", input.themeColor);
  const canonicalUrl = `https://menu.palsync.net/${encodeURIComponent(input.slug)}`;
  let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.append(canonical);
  }
  canonical.href = canonicalUrl;
}
