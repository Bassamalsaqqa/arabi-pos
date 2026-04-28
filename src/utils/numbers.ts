import type { Locale } from "@/i18n/dictionaries";

const ARABIC_INDIC_ZERO = 0x0660;
const PERSIAN_ZERO = 0x06f0;

export function toWesternDigits(value: string | number): string {
  return String(value)
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - ARABIC_INDIC_ZERO))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - PERSIAN_ZERO));
}

export function normalizeNumericInput(value: string): string {
  return toWesternDigits(value)
    .replace(/\u066b/g, ".")
    .replace(/\u066c/g, "")
    .replace(/\u060c/g, ".")
    .trim();
}

export function localeWithWesternDigits(locale: string): string {
  const base = locale.includes("-u-") ? locale.replace(/-u-.+$/, "") : locale;
  return `${base}-u-nu-latn`;
}

export function formatNumber(
  value: number,
  locale: Locale | string = "ar",
  options?: Intl.NumberFormatOptions,
): string {
  return toWesternDigits(
    new Intl.NumberFormat(localeWithWesternDigits(locale), {
      numberingSystem: "latn",
      ...options,
    }).format(value),
  );
}

export function parseLocalizedNumber(value: string): number {
  return Number(normalizeNumericInput(value));
}
