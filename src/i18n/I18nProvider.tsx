import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { dictionaries, type Locale, type TranslationKey } from "./dictionaries";

interface I18nContextValue {
  locale: Locale;
  dir: "rtl" | "ltr";
  setLocale: (l: Locale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

const LS_KEY = "pos.locale";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    if (typeof window === "undefined") return "ar";
    return (localStorage.getItem(LS_KEY) as Locale) || "ar";
  });

  const dir: "rtl" | "ltr" = locale === "ar" ? "rtl" : "ltr";

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    document.documentElement.dataset.locale = locale;
    document.body.dir = dir;
    localStorage.setItem(LS_KEY, locale);
  }, [locale, dir]);

  const setLocale = useCallback((l: Locale) => setLocaleState(l), []);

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

  const value = useMemo(() => ({ locale, dir, setLocale, t }), [locale, dir, setLocale, t]);
  return (
    <I18nContext.Provider value={value}>
      <DigitNormalizer key={locale} dir={dir} locale={locale}>
        {children}
      </DigitNormalizer>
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
  const numberSystem = "u-nu-arab";
  if (locale === "ar") {
    // Use Palestinian Arabic for ILS so the symbol/format matches local expectations.
    if (currency === "ILS") return `ar-PS-${numberSystem}`;
    return `ar-EG-${numberSystem}`;
  }
  return `en-US-${numberSystem}`;
}

/** Format money using current store currency. Tabular numerals applied via .num class. */
export function formatMoney(amount: number, currency = "ILS", locale: Locale = "ar") {
  try {
    return new Intl.NumberFormat(intlLocale(locale, currency), {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatNumber(n: number, locale: Locale = "ar") {
  return new Intl.NumberFormat(intlLocale(locale)).format(n);
}

export function formatDateTime(iso: string, locale: Locale = "ar") {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
}

export function formatDate(iso: string, locale: Locale = "ar") {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium" }).format(d);
}

export function formatDateLong(iso: string, locale: Locale = "ar") {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

const EXCLUDED_TAGS = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "TEXTAREA", "INPUT", "SVG", "PATH"]);

function toArabicDigits(text: string) {
  return text.replace(/[0-9]/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)] ?? digit);
}

function shouldNormalizeNode(node: Text) {
  const parent = node.parentElement;
  if (!parent) return false;
  return !EXCLUDED_TAGS.has(parent.tagName);
}

function normalizeSubtree(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    if (current.nodeType === Node.TEXT_NODE && shouldNormalizeNode(current as Text)) {
      nodes.push(current as Text);
    }
    current = walker.nextNode();
  }
  for (const node of nodes) {
    const next = toArabicDigits(node.nodeValue ?? "");
    if (next !== node.nodeValue) node.nodeValue = next;
  }
}

function DigitNormalizer({ children, dir, locale }: { children: ReactNode; dir: "rtl" | "ltr"; locale: Locale }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;

    const normalize = () => normalizeSubtree(root);
    normalize();

    const observer = new MutationObserver(() => normalize());
    observer.observe(root, { subtree: true, childList: true, characterData: true });

    return () => observer.disconnect();
  }, [locale, dir]);

  return (
    <div ref={ref} dir={dir} data-locale={locale} className="min-h-screen">
      {children}
    </div>
  );
}
