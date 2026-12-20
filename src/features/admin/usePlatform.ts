import { useI18n, formatDate, formatDateTime, formatMoney } from "@/i18n/I18nProvider";
import { platformText, type PlatformKey } from "@/i18n/platform";
import { ApiError } from "@/services/http";

export function failedField(cause: unknown) {
  if (cause instanceof ApiError) return Object.keys(cause.fields ?? {})[0];
  if (cause instanceof Error && "field" in cause && typeof cause.field === "string") return cause.field;
}

export function usePlatform() {
  const i18n = useI18n();
  const { locale } = i18n;
  const text = (key: PlatformKey) => platformText[key]?.[locale === "ar" ? 0 : 1] ?? "—";
  return {
    ...i18n, text,
    name: (row?: { name: string; nameAr?: string | null } | null) => row ? (locale === "ar" && row.nameAr) || row.name : "—",
    amount: (value?: number | null, currency = "ILS") => value == null || !Number.isFinite(value) ? "—" : formatMoney(value, currency, locale),
    day: (value?: string | null) => value ? formatDate(value, locale) : "—",
    time: (value?: string | null) => value ? formatDateTime(value, locale) : "—",
  };
}
