import { useId, useState } from "react";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { ReportSummary } from "@/types";
import { ReportRow } from "./ReportRow";
import { badgeToneStyle } from "./reportTokens";

export function ProfitStatement({ summary: s }: { summary: ReportSummary }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [expanded, setExpanded] = useState(false);
  const explanation = useId();
  const amount = (value: number | null) =>
    value != null && Number.isFinite(value) ? money(value) : "—";
  const profit = s.estimatedProfitAfterLosses;
  const complete = [s.grossMargin, s.expenseAmount, s.inventoryLosses, profit].every(Number.isFinite);

  return (
    <section aria-label={t("reports.profit")} className="min-w-0 space-y-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
      <div className="space-y-1">
        <h2 className="text-lg font-bold">{t("reports.profit")}</h2>
        {s.costLines > 0 && (
          <p className="text-sm text-muted-foreground">
            {t("figures.coverage", { known: s.costKnownLines, total: s.costLines })}
          </p>
        )}
      </div>
      <ul className="divide-y">
        {Number.isFinite(s.grossMargin) && (
          <ReportRow label={t("figures.margin")} value={amount(s.grossMargin)} />
        )}
        <ReportRow label={t("figures.inventoryLosses")} value={amount(s.inventoryLosses)} />
        <ReportRow label={t("figures.expenses")} value={amount(s.expenseAmount)} />
        <ReportRow
          label={t("figures.profit")}
          value={complete ? amount(profit) : "—"}
          valueTone={complete && profit != null && profit < 0 ? "negative" : "default"}
          emphasis
        />
      </ul>
      {!complete && (
        <p className="rounded-xl px-4 py-3 text-sm font-medium leading-relaxed" style={badgeToneStyle.amber}>
          {t(Number.isFinite(s.grossMargin) ? "figures.lossIncomplete" : "figures.incomplete")}
        </p>
      )}
      <button type="button" aria-expanded={expanded} aria-controls={explanation} onClick={() => setExpanded(!expanded)}
        className="min-h-11 rounded-lg py-3 text-start text-sm font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring">
        {locale === "ar" ? "كيف حُسب الربح؟" : "How is profit calculated?"}
      </button>
      <div id={explanation} hidden={!expanded} className="text-sm leading-relaxed">
        <p>{t("figures.grossNote")}</p>
        <p className="mt-2">{t("figures.lossNote")}</p>
      </div>
    </section>
  );
}
