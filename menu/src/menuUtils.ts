import { phoneDigits, validMenuPhone } from "../../src/utils/menuContact";
export { safeTableCode } from "../../src/utils/menuContact";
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

const formats = new Map<string, Intl.NumberFormat>();

export function formatMenuNumber(value: number, locale: MenuLocale, currency?: string): string {
  const key = locale + (currency ?? "");
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale === "ar" ? "ar-PS" : "en", {
      numberingSystem: "latn",
      ...(currency ? { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 } as const : {}),
    });
    formats.set(key, format);
  }
  return format.format(value);
}

export function localizedName(item: { name: string; nameAr?: string }, locale: MenuLocale): string {
  return locale === "ar" ? item.nameAr || item.name : item.name;
}

export function cappedWhatsAppUrl(phone: string, message: string): string | null {
  const number = phoneDigits(phone);
  if (!validMenuPhone(number) || !message || message.length > 3500) return null;
  const url = "https://wa.me/" + number + "?text=" + encodeURIComponent(message);
  return url.length <= 8000 ? url : null;
}

export function modifierSelectionsValid(
  groups: Array<{ key: string; required: boolean; minSelect?: number; maxSelect?: number; selectionType?: 'single' | 'multiple' }>,
  selected: Record<string, unknown[]>,
): boolean {
  return groups.every(group => allowedChoices(group, selected[group.key]?.length ?? 0));
}

export function safeHttpsUrl(value?: string | null): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!/^https:\/\//i.test(trimmed) || /\s/.test(trimmed)) return undefined;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname && !parsed.username && !parsed.password
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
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
