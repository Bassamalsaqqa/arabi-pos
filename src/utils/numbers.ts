import type { Locale } from "@/i18n/dictionaries";

import { toWesternDigits } from "./digits";
export { toWesternDigits };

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

// Thousands and decimals can have the same number of digits in quantities.
// Keep ambiguous punctuation visible so it cannot silently rescale stock.
export function quantityText(value: string) {
  return toWesternDigits(value).replace(/٫/g, ".").trim();
}

export function readQuantity(text: string, signed = false): number | null {
  const draft = quantityText(text);
  const raw = signed && draft.startsWith("-") ? draft.slice(1) : draft;
  return /^(?:\d{1,9}(?:\.\d{0,3})?|\.\d{1,3})$/.test(raw) ? Number(draft) : null;
}

export const measuredUnit = (unit?: string) => unit === "kg" || unit === "liter";

export function fitsUnit(value: number, unit?: string) {
  return Number.isFinite(value) && Math.abs(value) < 1e9 &&
    (measuredUnit(unit) ? Math.round(value * 1000) / 1000 === value : Number.isInteger(value));
}

/** Old receipts lack a unit. Only a fractional sale proves the item was measured. */
export function fitsReturnQuantity(value: number, item: { unit?: string | null; quantity: number }) {
  return item.unit == null && !Number.isInteger(item.quantity)
    ? Number.isFinite(value) && Math.abs(value) < 1e9 && Math.round(value * 1000) / 1000 === value
    : fitsUnit(value, item.unit ?? undefined);
}

function smallMetric(value: number) {
  const amount = Math.round(value * 1000);
  return amount % 10 !== 0 || (amount !== 0 && Math.abs(amount) < 1000);
}

export function metricLabel(unit: string | undefined, small: boolean, locale: Locale) {
  const ar = locale === "ar";
  if (unit === "kg") return small ? (ar ? "غ" : "g") : (ar ? "كغ" : "kg");
  if (unit === "liter") return small ? (ar ? "مل" : "ml") : (ar ? "لتر" : "L");
  return "";
}

/** Choose the unit once when opening a field. Never infer it from subsequent keystrokes. */
export type QuantityDraft = { text: string; small: boolean };

export function quantityDraft(unit?: string, value?: number, small = value == null || smallMetric(value)): QuantityDraft {
  small = measuredUnit(unit) && small;
  return { small, text: value == null ? "" : String(small ? Math.round(value * 1000) : value) };
}

/** Match the displayed balance without preselecting an amount to return or receive. */
export function remainingQuantityDraft(unit: string | undefined, remaining: number | null | undefined): QuantityDraft {
  return { ...quantityDraft(unit, remaining ?? undefined), text: "" };
}

export function readQuantityDraft({ text, small }: QuantityDraft, signed = false) {
  if (!small) return readQuantity(text, signed);
  const value = moneyText(text);
  const digits = signed && value.startsWith("-") ? value.slice(1) : value;
  return /^\d{1,12}$/.test(digits) ? Number(value) / 1000 : null;
}

/** Keep the saved precision by switching small metric amounts to grams or millilitres. */
export function formatQuantity(value: number, unit?: string, locale: Locale = "ar"): string {
  const { text, small } = quantityDraft(unit, Math.round(value * 1000) / 1000);
  const suffix = metricLabel(unit, small, locale);
  return suffix ? text + " " + suffix : text;
}
