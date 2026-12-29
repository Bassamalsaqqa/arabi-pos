import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, Equal } from "lucide-react";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { formatDate, useI18n } from "@/i18n/I18nProvider";
import type { ReceiptFilters, ReportEntryType, SalesRangeReport } from "@/types";
import { ReportRow } from "./ReportRow";
import { badgeToneStyle } from "./reportTokens";

export function TradingStatement({ report }: { report: SalesRangeReport }) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const { abilities } = useAuth();
  const canSell = hasAbility(abilities, "pos.sell");
  const [showCreditDetail, setShowCreditDetail] = useState(false);

  const {
    summary: s,
    range: { from, to },
  } = report;
  const link = (filter: ReceiptFilters) =>
    canSell ? receiptLink({ from, to, ...filter }) : undefined;
  const totals = (type: ReportEntryType) =>
    "/reports?" + new URLSearchParams({ from, to, entries: type });

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <section className="rounded-2xl border border-border/70 bg-card px-4 py-4 sm:px-5 sm:py-5">
        <h2 className="mb-2 text-lg font-bold">{t("figures.salesActivity")}</h2>
        <ul className="divide-y">
          <ReportRow
            label={t("figures.beforeReturns")}
            value={money(s.grossSales)}
            to={link({ kind: "sale" })}
          />
          <ReportRow label={t("figures.average")} value={money(s.averageOrderValue)} />
          <ReportRow
            label={t("figures.discount")}
            value={money(s.discountAmount)}
            to={link({ kind: "discount" })}
          />
          <ReportRow
            label={t("reports.voids") + " (" + s.voidCount + ")"}
            value={money(s.voidAmount)}
            to={link({ status: "voided" })}
          />
          {!!s.priorVoidAmount && (
            <ReportRow label={t("figures.priorVoid")} value={money(s.priorVoidAmount)} />
          )}
          <ReportRow
            label={t("figures.cashBack")}
            value={money(s.cashReturned)}
            to={link({ kind: "return", method: "cash" })}
          />
        </ul>
      </section>

      <section className="rounded-2xl border border-border/70 bg-card px-4 py-4 sm:px-5 sm:py-5">
        <h2 className="mb-2 text-lg font-bold">{t("figures.operations")}</h2>
        <ul className="divide-y">
          <ReportRow
            label={t("figures.expenses")}
            value={money(s.expenseAmount)}
            to={totals("expense")}
          />
          <ReportRow
            label={t("figures.collections")}
            value={money(s.collections)}
            to={totals("collection")}
          />
          <ReportRow
            label={t("figures.cashCollection")}
            value={money(s.cashCollected)}
            to={totals("cash_collection")}
          />
          {!!s.unclassifiedCollected && (
            <ReportRow label={t("figures.unknown")} value={money(s.unclassifiedCollected)} />
          )}
          <ReportRow
            label={
              t("figures.suppliers") +
              (s.supplierPaymentCount ? " (" + s.supplierPaymentCount + ")" : "")
            }
            value={money(s.supplierPayments)}
            to={totals("supplier")}
          />
        </ul>
      </section>

      <section className="rounded-2xl border border-border/70 bg-card px-4 py-4 sm:px-5 sm:py-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{t("figures.payments")}</h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={showCreditDetail}
            onClick={() => setShowCreditDetail((prev) => !prev)}
            className="min-h-11 rounded-xl text-primary font-semibold"
          >
            {showCreditDetail
              ? ar
                ? "إخفاء التفاصيل"
                : "Hide details"
              : t("figures.details")}
          </Button>
        </div>
        <ul className="divide-y">
          {(report.payments ?? []).map(({ method, amount }) => (
            <ReportRow
              key={method}
              label={t(`receipt.method.${method}`)}
              value={money(amount)}
              valueTone={amount < 0 ? "negative" : "default"}
              to={link({ method, kind: "posted" })}
            />
          ))}
        </ul>
        {showCreditDetail && (
          <ul className="mt-2 divide-y border-t pt-2">
            <ReportRow
              label={t("figures.redeemed")}
              value={money(s.creditRedeemed)}
              to={link({ kind: "sale", method: "store_credit" })}
            />
            <ReportRow
              label={t("figures.issued")}
              value={money(s.creditIssued)}
              to={link({ kind: "return", method: "store_credit" })}
            />
            <ReportRow
              label={t("figures.debtAdded")}
              value={money(s.debtAdded)}
              to={link({ kind: "sale", method: "debt" })}
            />
            <ReportRow
              label={t("figures.debtReturned")}
              value={money(s.debtReturned)}
              to={link({ kind: "return", method: "debt" })}
            />
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-2xl border border-border/70 bg-card px-4 py-4 sm:px-5 sm:py-5">
        <div className="space-y-1">
          <h2 className="text-lg font-bold">{t("reports.profit")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("figures.coverage", { known: s.costKnownLines, total: s.costLines })}
          </p>
        </div>
        {s.grossMargin == null || s.estimatedProfit == null ? (
          <p
            className="rounded-xl px-4 py-3 text-sm font-medium leading-relaxed"
            style={badgeToneStyle.amber}
          >
            {t("figures.incomplete")}
          </p>
        ) : (
          <>
            <ul className="divide-y">
              <ReportRow label={t("figures.margin")} value={money(s.grossMargin)} />
              <ReportRow
                label={t("figures.profit")}
                value={money(s.estimatedProfit)}
                valueTone={s.estimatedProfit < 0 ? "negative" : "default"}
                emphasis
              />
            </ul>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("figures.grossNote")}
            </p>
          </>
        )}
      </section>
    </div>
  );
}

export function Comparison({ report }: { report: SalesRangeReport }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const comparison = report.comparison;
  if (!comparison) return null;
  const { range, summary } = comparison;
  const difference =
    Math.round(report.summary.netSales * 100) - Math.round(summary.netSales * 100);
  const tone =
    difference > 0 ? badgeToneStyle.mint : difference < 0 ? badgeToneStyle.rose : undefined;

  return (
    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
      <span
        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold"
        style={tone}
      >
        {difference > 0 ? (
          <ArrowUpRight className="size-4 shrink-0" aria-hidden />
        ) : difference < 0 ? (
          <ArrowDownRight className="size-4 shrink-0" aria-hidden />
        ) : (
          <Equal className="size-4 shrink-0" aria-hidden />
        )}
        <span>
          {difference === 0
            ? t("figures.same")
            : t(difference > 0 ? "figures.more" : "figures.less", {
                amount: money(Math.abs(difference) / 100),
              })}
        </span>
      </span>
      <span>
        {t("figures.previous")} · {formatDate(range.from, locale)}
        {range.to !== range.from && " – " + formatDate(range.to, locale)}
      </span>
      <bdi dir="ltr" className="money num font-semibold text-foreground">
        {money(summary.netSales)}
      </bdi>
    </p>
  );
}
