import { lazy, Suspense, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, PackagePlus, RefreshCw, ShoppingCart } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { Button } from "@/components/ui/button";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { receiptLink } from "@/features/orders/receiptLinks";
import { Balances, ReportSummaryGrid } from "@/features/reports/components/ReportSummaryGrid";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { useMoney } from "@/hooks/useMoney";
import { formatDateLong, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Store } from "@/types";
import { formatQuantity } from "@/utils/numbers";
import { catalogName } from "@/utils/catalog";

export default function DashboardPage() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const { user } = useAuth();
  const { store } = useStore();
  const { day, zone } = useBusinessDay();
  const period = { from: day, to: day };
  const money = useMoney();
  const daily = useQuery({ queryKey: ["report", day], queryFn: () => api.reports.daily(day), staleTime: 0 });
  const recent = useQuery({ queryKey: ["orders", "recent", day], queryFn: ({ signal }) => api.orders.page({ ...period, limit: 5 }, undefined, signal), staleTime: 0 });
  const report = daily.isSuccess && daily.data;
  return <PageContainer>
    <TodayHeader key={user?.id + "/" + store?.id} day={day}
      store={user?.role === "owner" && store?.questionsAvailable && store.settings?.operations.ownerQuestions ? store : undefined} />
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
          <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-2">
            <h2 className="text-lg font-bold">{t("dashboard.recentOrders")}</h2>
            <Button variant="link" size="sm" className="px-0" asChild>
              <Link to="/orders" state={{ allDates: true }}>{t("history.showAll")}</Link>
            </Button>
          </div>
          {!recent.isSuccess ? <QueryState query={recent} /> : !recent.data.rows.length ?
            <p className="pb-3 text-muted-foreground">{locale === "ar" ? "لا توجد فواتير اليوم" : "No receipts yet today"}</p> : <ul className="divide-y">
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
          <h2 className="flex min-h-14 items-center text-lg font-bold">{t("dashboard.topProducts")}</h2>
          {report.topProducts.length === 0 ? <p className="pb-3 text-muted-foreground">{locale === "ar" ? "ستظهر المنتجات هنا بعد البيع" : "Sold items will appear here"}</p> :
            <ol className="divide-y">{report.topProducts.map((product, i) => <li key={product.productId ?? i}>
              <Link to={receiptLink({ ...period, kind: "posted", productId: product.productId })}
                className="flex items-center gap-3 py-3 hover:text-primary">
                <span className="min-w-0 break-words font-medium">{catalogName(product, locale)}
                  {product.quantity != null && product.unit && <span className="block text-sm text-muted-foreground">
                    {product.unit === "piece" || product.unit === "box" ? t(`products.unit.${product.unit}`) : t("orders.column.items")}
                    {" · "}<bdi dir="ltr">{formatQuantity(product.quantity, product.unit, locale)}</bdi>
                  </span>}
                </span>
                <bdi className="num ms-auto shrink-0 font-bold">{money(product.total)}</bdi><ChevronRight className="size-4 shrink-0 rtl:rotate-180" />
              </Link>
            </li>)}</ol>}
        </section>}
      </div>
    </div>
  </PageContainer>;
}

function loadPanel() {
  return lazy(() => import("./components/ShopQuestions").catch(() => ({ default: QuestionsUnavailable })));
}

function QuestionsUnavailable() {
  const { t } = useI18n();
  return <p role="alert" className="border-t p-4">{t("common.loadError")}</p>;
}

function TodayHeader({ store, day }: { store?: Store; day: string }) {
  const { t, locale } = useI18n();
  const [Panel, setPanel] = useState<ReturnType<typeof loadPanel>>();
  const button = useRef<HTMLButtonElement>(null);
  return <div onKeyDown={event => {
    if (event.key === "Escape" && Panel) {
      setPanel(undefined);
      button.current?.focus();
    }
  }}>
    <PageHeader title={t("figures.today")} divider={!Panel}
      subtitle={<span className="flex flex-wrap items-center gap-x-2">
        {formatDateLong(day, locale)}
        {store && <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1">
          <bdi className="min-w-0 break-words font-semibold text-foreground">{catalogName(store, locale)}</bdi>
          <Button ref={button} variant="ghost" className="min-h-11 px-2 text-primary" aria-expanded={!!Panel}
            onClick={() => setPanel(Panel ? undefined : loadPanel())}>
            {t("questions.title")}<ChevronDown aria-hidden className={Panel ? "rotate-180" : ""} />
          </Button>
        </span>}
      </span>}
      actions={<>
        <Button variant="outline" asChild><Link to="/reports">{t("nav.reports")}</Link></Button>
        <Button asChild size="lg" className="px-4 text-base font-semibold">
          <Link to="/pos"><ShoppingCart />{t("history.openPos")}</Link>
        </Button>
      </>} />
    {Panel && store && <div className="surface-panel mb-5">
      <Suspense fallback={<p role="status" className="p-4">{t("common.loading")}</p>}>
        <Panel key={day + locale} store={store} />
      </Suspense>
    </div>}
  </div>;
}
