import { ReportRow } from "./ReportRow";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { formatDate, useI18n } from "@/i18n/I18nProvider";
import type { ReceiptFilters, ReportEntryType, SalesRangeReport } from "@/types";

export function TradingStatement({ report }: { report: SalesRangeReport }) {
  const { t } = useI18n();
  const money = useMoney();
  const { summary: s, range: { from, to } } = report;
  const link = (filter: ReceiptFilters) => receiptLink({ from, to, ...filter });
  const totals = (type: ReportEntryType) => "/reports?" + new URLSearchParams({ from, to, entries: type });
  return <div className="page-grid lg:grid-cols-2">
    <section className="surface-panel px-4 py-3 sm:px-5 sm:py-4">
      <h2 className="mb-1 text-lg font-bold">{t("figures.salesActivity")}</h2>
      <ul className="divide-y">
        <ReportRow label={t("figures.beforeReturns")} value={money(s.grossSales)} to={link({ kind: "sale" })} />
        <ReportRow label={t("figures.average")} value={money(s.averageOrderValue)} />
        <ReportRow label={t("figures.discount")} value={money(s.discountAmount)} to={link({ kind: "discount" })} />
        <ReportRow label={t("reports.voids") + " (" + s.voidCount + ")"} value={money(s.voidAmount)} to={link({ status: "voided" })} />
        {!!s.priorVoidAmount && <ReportRow label={t("figures.priorVoid")} value={money(s.priorVoidAmount)} />}
        <ReportRow label={t("figures.cashBack")} value={money(s.cashReturned)} to={link({ kind: "return", method: "cash" })} />
      </ul>
    </section>
    <section className="surface-panel px-4 py-3 sm:px-5 sm:py-4">
      <h2 className="mb-1 text-lg font-bold">{t("figures.operations")}</h2>
      <ul className="divide-y">
        <ReportRow label={t("figures.expenses")} value={money(s.expenseAmount)} to={totals("expense")} />
        <ReportRow label={t("figures.collections")} value={money(s.collections)} to={totals("collection")} />
        <ReportRow label={t("figures.cashCollection")} value={money(s.cashCollected)} to={totals("cash_collection")} />
        {!!s.unclassifiedCollected && <ReportRow label={t("figures.unknown")} value={money(s.unclassifiedCollected)} />}
        <ReportRow label={t("figures.suppliers") + (s.supplierPaymentCount ? " (" + s.supplierPaymentCount + ")" : "")}
          value={money(s.supplierPayments)} to={totals("supplier")} />
      </ul>
    </section>
    <section className="surface-panel px-4 py-3 sm:px-5 sm:py-4">
      <h2 className="mb-1 text-lg font-bold">{t("figures.payments")}</h2>
      <ul className="divide-y">
        {report.payments.map(({ method, amount }) =>
          <ReportRow key={method} label={t(`receipt.method.${method}`)} value={money(amount)} to={link({ method, kind: "posted" })} />)}
      </ul>
      <details className="border-t">
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-primary">{t("figures.details")}</summary>
        <ul className="divide-y">
          <ReportRow label={t("figures.redeemed")} value={money(s.creditRedeemed)} to={link({ kind: "sale", method: "store_credit" })} />
          <ReportRow label={t("figures.issued")} value={money(s.creditIssued)} to={link({ kind: "return", method: "store_credit" })} />
          <ReportRow label={t("figures.debtAdded")} value={money(s.debtAdded)} to={link({ kind: "sale", method: "debt" })} />
          <ReportRow label={t("figures.debtReturned")} value={money(s.debtReturned)} to={link({ kind: "return", method: "debt" })} />
        </ul>
      </details>
    </section>
    <section className="surface-panel space-y-2 px-4 py-3 sm:px-5 sm:py-4">
      <h2 className="text-lg font-bold">{t("reports.profit")}</h2>
      <p className="text-sm text-muted-foreground">{t("figures.coverage", { known: s.costKnownLines, total: s.costLines })}</p>
      {s.grossMargin == null || s.estimatedProfit == null ? <p className="text-sm">{t("figures.incomplete")}</p> : <>
        <ul className="divide-y">
          <ReportRow label={t("figures.margin")} value={money(s.grossMargin)} />
          <ReportRow label={t("figures.profit")} value={money(s.estimatedProfit)} emphasis />
        </ul>
        <p className="text-sm leading-relaxed text-muted-foreground">{t("figures.grossNote")}</p>
      </>}
    </section>
  </div>;
}

export function Comparison({ report }: { report: SalesRangeReport }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { range, summary } = report.comparison;
  const difference = Math.round(report.summary.netSales * 100) - Math.round(summary.netSales * 100);
  return <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
    <strong className="text-foreground">{difference === 0 ? t("figures.same")
      : t(difference > 0 ? "figures.more" : "figures.less", { amount: money(Math.abs(difference) / 100) })}</strong>
    <span>{t("figures.previous")} · {formatDate(range.from, locale)}{range.to !== range.from && " – " + formatDate(range.to, locale)}</span>
    <bdi className="num">{money(summary.netSales)}</bdi>
  </p>;
}
