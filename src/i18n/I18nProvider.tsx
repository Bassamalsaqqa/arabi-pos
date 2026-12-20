import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { dictionaries, type Locale, type TranslationKey } from "./dictionaries";
import { formatNumber as formatWesternNumber, localeWithWesternDigits, toWesternDigits } from "@/utils/numbers";

interface I18nContextValue {
  locale: Locale;
  dir: "rtl" | "ltr";
  setLocale: (l: Locale) => void;
  applyStoreDefault: (locale?: Locale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

const LS_KEY = "pos.locale";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    if (typeof window === "undefined") return "ar";
    return localStorage.getItem(LS_KEY) === "en" ? "en" : "ar";
  });

  const dir: "rtl" | "ltr" = locale === "ar" ? "rtl" : "ltr";

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    document.documentElement.dataset.locale = locale;
    document.body.dir = dir;
  }, [locale, dir]);

  const setLocale = useCallback((next: Locale) => {
    localStorage.setItem(LS_KEY, next);
    setLocaleState(next);
  }, []);
  const applyStoreDefault = useCallback((value?: Locale) => {
    if (!localStorage.getItem(LS_KEY)) setLocaleState(value ?? "ar");
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      let s = dictionaries[locale][key] ?? dictionaries.ar[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          s = s.replace(`{${k}}`, String(v));
        }
      }
      return s;
    },
    [locale],
  );

  const value = useMemo(() => ({ locale, dir, setLocale, applyStoreDefault, t }), [locale, dir, setLocale, applyStoreDefault, t]);
  return (
    <I18nContext.Provider value={value}>
      <div dir={dir} data-locale={locale} className="min-h-dvh">
        {children}
      </div>
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}

/** Pick the most natural Intl locale for a given app locale + currency. */
function intlLocale(locale: Locale, currency?: string) {
  if (locale === "ar") {
    // Use Palestinian Arabic for ILS so the symbol/format matches local expectations.
    if (currency === "ILS") return localeWithWesternDigits("ar-PS");
    return localeWithWesternDigits("ar-EG");
  }
  return localeWithWesternDigits("en-US");
}

const moneyFormats = new Map<string, Intl.NumberFormat>();
export function formatMoney(amount: number, currency = "ILS", locale: Locale = "ar") {
  try {
    const key = locale + currency;
    let formatter = moneyFormats.get(key);
    if (!formatter) {
      formatter = new Intl.NumberFormat(intlLocale(locale, currency), {
        style: "currency",
        currency,
        numberingSystem: "latn",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      moneyFormats.set(key, formatter);
    }
    return formatter.format(amount);
  } catch {
    return toWesternDigits(`${amount.toFixed(2)} ${currency}`);
  }
}

export function formatNumber(n: number, locale: Locale = "ar", options?: Intl.NumberFormatOptions) {
  return formatWesternNumber(n, intlLocale(locale), options);
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();

function displayDate(iso: string, locale: Locale, style: "time" | "day" | "long", zone: string) {
  const date = new Date(iso);
  if (!Number.isFinite(date.valueOf())) return "—";
  const timeZone = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "UTC" : zone;
  const key = [locale, style, timeZone].join("/");
  if (!dateFormats.has(key)) {
    const options: Intl.DateTimeFormatOptions = style === "long"
      ? { weekday: "long", day: "numeric", month: "long", year: "numeric" }
      : { dateStyle: "medium", timeStyle: style === "time" ? "short" : undefined };
    dateFormats.set(key, new Intl.DateTimeFormat(intlLocale(locale), { ...options, timeZone, numberingSystem: "latn" }));
  }
  return toWesternDigits(dateFormats.get(key)!.format(date));
}

export function formatDateTime(iso: string, locale: Locale = "ar", timeZone = "Asia/Hebron") {
  return displayDate(iso, locale, "time", timeZone);
}

export function formatDate(iso: string, locale: Locale = "ar", timeZone = "Asia/Hebron") {
  return displayDate(iso, locale, "day", timeZone);
}

export function formatDateLong(iso: string, locale: Locale = "ar", timeZone = "Asia/Hebron") {
  return displayDate(iso, locale, "long", timeZone);
}
