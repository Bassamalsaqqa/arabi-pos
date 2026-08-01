export type MenuLocale = "ar" | "en";

export function formatMenuNumber(value: number, locale: MenuLocale, currency?: string): string {
  return new Intl.NumberFormat(`${locale}-u-nu-latn`, currency
    ? { style: "currency", currency, numberingSystem: "latn" }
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
