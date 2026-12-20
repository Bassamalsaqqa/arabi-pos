import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronRight, PackagePlus, RefreshCw, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { receiptLink } from "@/features/orders/receiptLinks";
import { Balances, ReportSummaryGrid } from "@/features/reports/components/ReportSummaryGrid";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { useMoney } from "@/hooks/useMoney";
import { formatDateLong, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { formatQuantity } from "@/utils/numbers";
import { catalogName } from "@/utils/catalog";

export default function DashboardPage() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const { day, zone } = useBusinessDay();
  const period = { from: day, to: day };
  const money = useMoney();
  const daily = useQuery({ queryKey: ["report", day], queryFn: () => api.reports.daily(day), staleTime: 0 });
  const recent = useQuery({ queryKey: ["orders", "recent", day], queryFn: ({ signal }) => api.orders.page({ ...period, limit: 5 }, undefined, signal), staleTime: 0 });
  const report = daily.isSuccess && daily.data;
  return <PageContainer>
    <PageHeader title={t("figures.today")} subtitle={formatDateLong(day, locale)}
      actions={<>
        <Button variant="outline" asChild><Link to="/reports">{t("nav.reports")}</Link></Button>
        <Button asChild size="lg"><Link to="/pos"><ShoppingCart />{t("nav.pos")}</Link></Button>
      </>} />
    <div className="space-y-6">
      {!report ? <QueryState query={daily} /> : <>
        <div>
          <ReportSummaryGrid summary={report.summary} period={period} live zone={zone} />
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-sm text-muted-foreground">
            <span>{t("figures.updated", { at: formatDateTime(report.asOf, locale, zone) })}</span>
            <Button variant="ghost" size="sm" disabled={daily.isFetching} onClick={() => { void daily.refetch(); void recent.refetch(); void client.invalidateQueries({ queryKey: ["session"] }); }}>
              <RefreshCw />{t("figures.refresh")}
            </Button>
          </div>
        </div>
        {report.current?.activeProducts === 0 && <EmptyState title={t("branch.empty.title")} action={
          <Button asChild><Link to="/products"><PackagePlus />{t("branch.empty.cta")}</Link></Button>} />}
        {report.current && <Balances current={report.current} />}
      </>}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="surface-panel min-w-0 px-4 pb-2">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">{t("dashboard.recentOrders")}</h2>
            <Button variant="link" size="sm" asChild><Link to="/orders">{t("dashboard.viewAll")}</Link></Button>
          </div>
          {!recent.isSuccess ? <QueryState query={recent} /> : !recent.data.rows.length ?
            <p className="py-5 text-muted-foreground">{t("figures.empty")}</p> : <ul className="divide-y">
              {recent.data.rows.map(order => <li key={order.id}>
                <Link to={receiptLink({ id: order.id })} className="flex items-center justify-between gap-2 py-3 hover:text-primary">
                  <span className="min-w-0"><bdi className="num font-semibold">{order.receiptNumber}</bdi>
                    <span className="block text-sm text-muted-foreground">
                      {order.status === "voided" ? t("orders.status.voided") : order.refundOfOrderId ? t("history.refund")
                        : order.methods.map(method => t(`receipt.method.${method}`)).join(" + ")}
                    </span>
                  </span>
                  <bdi className="num ms-auto font-bold">{money(order.total)}</bdi><ChevronRight className="size-4 rtl:rotate-180" />
                </Link>
              </li>)}
            </ul>}
        </section>
        {report && <section className="surface-panel min-w-0 px-4 pb-2">
          <h2 className="flex min-h-16 items-center text-lg font-bold">{t("dashboard.topProducts")}</h2>
          {report.topProducts.length === 0 ? <p className="py-5 text-muted-foreground">{t("figures.empty")}</p> :
            <ol className="divide-y">{report.topProducts.map((product, i) => <li key={product.productId ?? i}>
              <Link to={receiptLink({ ...period, kind: "posted", productId: product.productId })}
                className="flex items-center gap-3 py-3 hover:text-primary">
                <span className="min-w-0 break-words font-medium">{catalogName(product, locale)}
                  <span className="block text-sm text-muted-foreground">{t("orders.column.items")} · <bdi>{formatQuantity(product.quantity, product.unit, locale)}</bdi></span>
                </span>
                <bdi className="num ms-auto shrink-0 font-bold">{money(product.total)}</bdi><ChevronRight className="size-4 shrink-0 rtl:rotate-180" />
              </Link>
            </li>)}</ol>}
        </section>}
      </div>
    </div>
  </PageContainer>;
}
