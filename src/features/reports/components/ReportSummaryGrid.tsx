import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AccountSummary, type SummaryValue } from "@/components/AccountSummary";
import type { DateRange } from "@/utils/storeTime";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CurrentBalances, ReceiptFilters, ReportSummary } from "@/types";

export function ReportSummaryGrid({ summary, period, live, zone }: {
  summary: ReportSummary;
  period: DateRange;
  live: boolean;
  zone?: string;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const money = useMoney();
  const shift = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, enabled: live, staleTime: 0 });
  const session = shift.data;
  const stats = useQuery({ queryKey: ["session", "stats", session?.id], queryFn: () => api.cashSessions.stats(session!.id),
    enabled: live && !!session && !shift.isError, staleTime: 0 });
  const receipts = (filters: ReceiptFilters) => () => navigate(receiptLink({ ...period, ...filters }));
  const items: SummaryValue[] = [
    { label: t("figures.net"), value: money(summary.netSales), detail: t("figures.orderCount", { count: summary.orderCount }),
      onSelect: receipts({ kind: "posted" }) },
    { label: t("figures.cash"), value: money(summary.cashReceived), detail: t("figures.cashApplied"),
      onSelect: receipts({ method: "cash", kind: "sale" }) },
    { label: t("reports.refunds"), value: money(summary.refundAmount), detail: t("figures.refundCount", { count: summary.refundCount }),
      onSelect: receipts({ kind: "return" }) },
  ];
  if (!live) {
    items.push({ label: t("figures.beforeReturns"), value: money(summary.grossSales), onSelect: receipts({ kind: "sale" }) });
  } else if (shift.isError || (session && stats.isError)) {
    items.push({ label: t("session.expectedCash"), value: t("figures.missing"), detail: t("common.retry"),
      onSelect: () => void (shift.isError ? shift : stats).refetch() });
  } else if (shift.isPending || (session && stats.isPending)) {
    items.push({ label: t("session.expectedCash"), value: "…", detail: t("common.loading") });
  } else if (!session) {
    items.push({ label: t("history.closed"), value: t("session.open"), onSelect: () => navigate("/cash-sessions") });
  } else {
    const current = stats.data;
    items.push({ label: t("session.expectedCash"), value: current?.blindClose ? t("figures.blind") :
      current?.expectedCash == null ? "—" : money(current.expectedCash),
      detail: t("figures.opening", { date: formatDateTime(session.openedAt, locale, zone) }), onSelect: () => navigate("/cash-sessions") });
  }
  return <AccountSummary items={items} className="grid-cols-2 lg:grid-cols-4 [&>button:first-child]:bg-primary-soft [&>button:first-child]:text-primary" />;
}

export function Balances({ current }: { current: CurrentBalances }) {
  const { t } = useI18n();
  const money = useMoney();
  const navigate = useNavigate();
  return <section className="space-y-3">
    <h2 className="text-lg font-bold">{t("figures.current")}</h2>
    <AccountSummary className="grid-cols-1 sm:grid-cols-3 max-sm:[&>button]:grid max-sm:[&>button]:grid-cols-[1fr_auto] max-sm:[&>button]:items-center" items={[
      { label: t("dashboard.totalDebt"), value: money(current.customerDebt), onSelect: () => navigate("/customer-debts") },
      { label: t("reports.suppliersPayable"), value: money(current.outstandingBills), onSelect: () => navigate("/supplier-bills") },
      { label: t("reports.lowStockCount"), value: String(current.lowStock), onSelect: () => navigate("/products?lowStock=1") },
    ]} />
  </section>;
}
