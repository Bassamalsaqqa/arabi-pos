import type { OnlineMenuAppearance, OnlineMenuServiceMode } from "../../src/types";
import { allowedChoices } from "../../src/utils/modifierLimits";
import { formatMenuNumber, localizedName, type MenuLocale } from "./menuUtils";

export type Language = {
  ar: boolean;
  locale: MenuLocale;
  money: (cents: number) => string;
};

export function words(locale: MenuLocale, currency: string): Language {
  return { ar: locale === "ar", locale, money: price => formatMenuNumber(price / 100, locale, currency) };
}

type Named = { key: string; name: string; nameAr?: string };
export type Choice = Named & { priceDelta: number };
export type Group = Named & {
  selectionType: "single" | "multiple";
  required: boolean;
  minSelect?: number;
  maxSelect?: number;
  options: Choice[];
};
export type Product = Named & {
  description?: string;
  descriptionAr?: string;
  price: number;
  unit: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  modifierGroups: Group[];
};
export type Service = OnlineMenuServiceMode;
export type Menu = {
  slug: string;
  store: { name: string; nameAr?: string; phone?: string; address?: string; logoUrl?: string; currency: string; theme: OnlineMenuAppearance };
  serviceModes: Service[];
  simulation: boolean;
  whatsappNumber: string | null;
  defaultLocale: MenuLocale;
  menuNote?: string;
  menuNoteAr?: string;
  orderingNote?: string;
  orderingNoteAr?: string;
  availability: { isOpen: boolean };
  categories: Array<Named & { products: Product[] }>;
};
export type Line = {
  id: string;
  product: Product;
  choices: Choice[];
  quantity: number;
  issue?: "options" | "stock" | "missing" | "price";
  previous?: number;
};
export type BasketCheck = Menu & { unavailable: string[] };
export const lineLimit = 30;
export const quantityLimit = 99;
export const moneyLimit = 999_999_999_999;
export const cents = (value: number) => Math.round(value * 100);
export const unitPrice = ({ product, choices }: Pick<Line, "product" | "choices">) =>
  choices.reduce((sum, option) => sum + cents(option.priceDelta), cents(product.price));
export const amount = (line: Line) => unitPrice(line) * line.quantity;
export const total = (lines: Line[]) => lines.reduce((sum, item) => sum + amount(item), 0);

export function validLine(line: Line) {
  const keys = new Set(line.choices.map(choice => choice.key));
  let matched = 0;
  for (const group of line.product.modifierGroups) {
    const selected = group.options.filter(option => keys.has(option.key));
    if (!allowedChoices(group, selected.length)) return false;
    matched += selected.length;
  }
  return matched === line.choices.length && matched === keys.size
    && Number.isInteger(line.quantity) && line.quantity >= 1 && line.quantity <= quantityLimit
    && unitPrice(line) >= 0 && amount(line) <= moneyLimit;
}

/** Rebuild prices and selections from public catalog data. Keep unavailable lines visible for correction. */
export function reconcile(lines: Line[], check: BasketCheck): Line[] {
  const products = new Map(check.categories.flatMap(group => group.products.map(product => [product.key, product] as const)));
  const unavailable = new Set(check.unavailable);
  return lines.map(line => {
    const product = products.get(line.product.key);
    if (!product) return { ...line, issue: "missing" };
    const keys = new Set(line.choices.map(option => option.key));
    const choices = product.modifierGroups.flatMap(group => group.options.filter(option => keys.has(option.key)));
    const fresh: Line = { id: line.id, product, quantity: line.quantity, choices };
    if (!validLine(fresh) || choices.length !== line.choices.length || product.unit !== line.product.unit) return { ...line, issue: "options" };
    if (unavailable.has(product.key)) return { ...fresh, issue: "stock" };
    if (amount(fresh) !== amount(line)) return { ...fresh, issue: "price", previous: amount(line) };
    if (product.name !== line.product.name || product.nameAr !== line.product.nameAr || choices.some(option =>
      !line.choices.some(old => old.key === option.key && option.name === old.name && option.nameAr === old.nameAr))) {
      return { ...fresh, issue: "options" };
    }
    return fresh;
  });
}

export function unitLabel(product: Product, locale: MenuLocale) {
  const ar = locale === "ar";
  if (product.unit === "kg") return ar ? "كغم" : "kg";
  if (product.unit === "liter") return ar ? "لتر" : "L";
  if (product.unit === "box") return ar ? "علبة" : "box";
  return "";
}

export function serviceLabel(mode: Service, locale: MenuLocale, table?: string) {
  const labels = locale === "ar" ? { pickup: "استلام", delivery: "توصيل", dine_in: "داخل المطعم" }
    : { pickup: "Pickup", delivery: "Delivery", dine_in: "Dine in" };
  return labels[mode] + (mode === "dine_in" && table ? (locale === "ar" ? " · طاولة " : " · Table ") + table : "");
}

export const disclaimer = (locale: MenuLocale) => locale === "ar"
  ? "الطلب بانتظار تأكيد المتجر للسعر والتوفر والتوصيل."
  : "This is a request until the store confirms price, availability and delivery.";

export function compose(lines: Line[], menu: Menu, locale: MenuLocale, mode: Service, table?: string) {
  if (!lines.length || lines.length > lineLimit || !menu.availability.isOpen || !menu.serviceModes.includes(mode)
    || lines.some(line => line.issue || !validLine(line)) || total(lines) > moneyLimit) return null;
  if (menu.simulation) return null;
  const price = (value: number) => formatMenuNumber(value / 100, locale, menu.store.currency);
  const name = (item: Named) => localizedName(item, locale).replace(/\s+/g, " ").trim();
  const rows = lines.map((line, index) => {
    const options = line.choices.length ? " (" + line.choices.map(name).join(locale === "ar" ? "، " : ", ") + ")" : "";
    const quantity = [line.quantity, unitLabel(line.product, locale)].filter(Boolean).join(" ");
    return `${index + 1}. ${quantity} × ${name(line.product)}${options} · ${price(amount(line))}`;
  });
  return [
    (locale === "ar" ? "طلب من " : "Request from ") + localizedName(menu.store, locale),
    serviceLabel(mode, locale, table), "", ...rows, "",
    (locale === "ar" ? "المجموع التقديري " : "Estimated total ") + price(total(lines)),
    disclaimer(locale),
  ].join("\n");
}
