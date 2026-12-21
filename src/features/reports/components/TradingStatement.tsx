import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { formatDate, useI18n } from "@/i18n/I18nProvider";
import type { ReceiptFilters, ReportEntryType, SalesRangeReport } from "@/types";

function Entry({ label, value, to, emphasis }: { label: string; value: ReactNode; to?: string; emphasis?: boolean }) {
  const content = <>
    <span className="min-w-0">{label}</span>
    <bdi className="num ms-auto font-semibold">{value}</bdi>
    {to && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />}
  </>;
  const layout = "flex min-h-12 flex-wrap items-center gap-x-2 py-2";
  return <li className={emphasis ? "font-semibold" : undefined}>
    {to ? <Link to={to} className={layout + " hover:text-primary"}>{content}</Link> : <div className={layout}>{content}</div>}
  </li>;
}

export function TradingStatement({ report }: { report: SalesRangeReport }) {
  const { t } = useI18n();
  const money = useMoney();
  const { summary: s, range: { from, to } } = report;
  const link = (filter: ReceiptFilters) => receiptLink({ from, to, ...filter });
  const totals = (type: ReportEntryType) => "/reports?" + new URLSearchParams({ from, to, entries: type });
  return <div className="grid gap-4 lg:grid-cols-2">
    <div className="grid min-w-0 content-start gap-4">
      <section className="surface-panel p-4">
        <h2 className="mb-1 text-lg font-bold">{t("figures.salesActivity")}</h2>
        <ul className="divide-y">
          <Entry label={t("figures.beforeReturns")} value={money(s.grossSales)} to={link({ kind: "sale" })} />
          <Entry label={t("figures.average")} value={money(s.averageOrderValue)} />
          <Entry label={t("figures.discount")} value={money(s.discountAmount)} to={link({ kind: "discount" })} />
          <Entry label={t("reports.voids") + " (" + s.voidCount + ")"} value={money(s.voidAmount)} to={link({ status: "voided" })} />
          {!!s.priorVoidAmount && <Entry label={t("figures.priorVoid")} value={money(s.priorVoidAmount)} />}
          <Entry label={t("figures.cashBack")} value={money(s.cashReturned)} to={link({ kind: "return", method: "cash" })} />
        </ul>
      </section>
      <section className="surface-panel p-4">
        <h2 className="mb-1 text-lg font-bold">{t("figures.operations")}</h2>
        <ul className="divide-y">
          <Entry label={t("figures.expenses")} value={money(s.expenseAmount)} to={totals("expense")} />
          <Entry label={t("figures.collections")} value={money(s.collections)} to={totals("collection")} />
          <Entry label={t("figures.cashCollection")} value={money(s.cashCollected)} to={totals("cash_collection")} />
          {!!s.unclassifiedCollected && <Entry label={t("figures.unknown")} value={money(s.unclassifiedCollected)} />}
          <Entry label={t("figures.suppliers") + (s.supplierPaymentCount ? " (" + s.supplierPaymentCount + ")" : "")}
            value={money(s.supplierPayments)} to={totals("supplier")} />
        </ul>
      </section>
    </div>
    <div className="grid min-w-0 content-start gap-4">
      <section className="surface-panel p-4">
        <h2 className="mb-1 text-lg font-bold">{t("figures.payments")}</h2>
        <ul className="divide-y">
          {report.payments.map(({ method, amount }) =>
            <Entry key={method} label={t(`receipt.method.${method}`)} value={money(amount)} to={link({ method, kind: "posted" })} />)}
        </ul>
        <details className="border-t text-sm">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-primary">{t("figures.details")}</summary>
          <ul className="divide-y">
            <Entry label={t("figures.redeemed")} value={money(s.creditRedeemed)} to={link({ kind: "sale", method: "store_credit" })} />
            <Entry label={t("figures.issued")} value={money(s.creditIssued)} to={link({ kind: "return", method: "store_credit" })} />
            <Entry label={t("figures.debtAdded")} value={money(s.debtAdded)} to={link({ kind: "sale", method: "debt" })} />
            <Entry label={t("figures.debtReturned")} value={money(s.debtReturned)} to={link({ kind: "return", method: "debt" })} />
          </ul>
        </details>
      </section>
      <section className="surface-panel space-y-2 p-4">
        <h2 className="text-lg font-bold">{t("reports.profit")}</h2>
        <p className="text-sm text-muted-foreground">{t("figures.coverage", { known: s.costKnownLines, total: s.costLines })}</p>
        {s.grossMargin == null || s.estimatedProfit == null ? <p className="text-sm">{t("figures.incomplete")}</p> : <>
          <ul className="divide-y">
            <Entry label={t("figures.margin")} value={money(s.grossMargin)} />
            <Entry label={t("figures.profit")} value={money(s.estimatedProfit)} emphasis />
          </ul>
          <p className="text-sm leading-relaxed text-muted-foreground">{t("figures.grossNote")}</p>
        </>}
      </section>
    </div>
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
