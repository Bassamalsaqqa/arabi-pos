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

// Keep typed text separate from its value. Reject ambiguous grouping and extra precision.
export function moneyText(value: string) {
  return toWesternDigits(value).replace(/[\u066b\u060c]/g, ".").trim();
}

export function readMoney(text: string, signed = false): number | null {
  const draft = moneyText(text);
  const negative = signed && draft.startsWith("-");
  const raw = negative ? draft.slice(1) : draft;
  if (!/^(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  return (negative ? -1 : 1) * (Number(whole) * 100 + Number(fraction.padEnd(2, "0"))) / 100;
}

export function readQuantity(text: string, signed = false): number | null {
  const draft = moneyText(text);
  const raw = signed && draft.startsWith("-") ? draft.slice(1) : draft;
  return /^(?:\d{1,9}(?:\.\d{0,3})?|\.\d{1,3})$/.test(raw) ? Number(draft) : null;
}

export const measuredUnit = (unit?: string) => unit === "kg" || unit === "liter";

export function fitsUnit(value: number, unit?: string) {
  return Number.isFinite(value) && Math.abs(value) < 1e9 &&
    (measuredUnit(unit) ? Math.round(value * 1000) / 1000 === value : Number.isInteger(value));
}

/** Keep the saved precision by switching small metric amounts to grams or millilitres. */
export function formatQuantity(value: number, unit?: string, locale: Locale = "ar"): string {
  const amount = Math.round(value * 1000);
  const ar = locale === "ar";
  if (unit === "kg" || unit === "liter") {
    const small = amount % 10 !== 0 || (amount !== 0 && Math.abs(amount) < 1000);
    const suffix = unit === "kg"
      ? (small ? (ar ? "غ" : "g") : (ar ? "كغ" : "kg"))
      : (small ? (ar ? "مل" : "ml") : (ar ? "لتر" : "L"));
    return (small ? amount : amount / 1000) + " " + suffix;
  }
  return String(amount / 1000);
}
