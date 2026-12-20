import { useI18n, formatMoney as fmtMoneyRaw } from "@/i18n/I18nProvider";
import { useCurrency } from "@/app/StoreProvider";
import { useCallback } from "react";

/** Hook that formats money using current locale + store currency. */
export function useMoney() {
  const { locale } = useI18n();
  const currency = useCurrency();
  return useCallback((amount: number) => fmtMoneyRaw(amount, currency, locale), [currency, locale]);
}
