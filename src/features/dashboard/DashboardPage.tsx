import { useMerchantReturn } from "@/hooks/merchantReads";
import { lazy, Suspense, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  MessageSquareText,
  PackagePlus,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
} from "lucide-react";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { receiptLink } from "@/features/orders/receiptLinks";
import { ExceptionInbox } from "@/features/reports/components/ExceptionInbox";
import { ProfitStatement } from "@/features/reports/components/ProfitStatement";
import { ReportRow } from "@/features/reports/components/ReportRow";
import {
  Balances,
  DrawerReadinessCard,
  ReportSummaryGrid,
} from "@/features/reports/components/ReportSummaryGrid";
import { badgeToneStyle } from "@/features/reports/components/reportTokens";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { useMoney } from "@/hooks/useMoney";
import { formatDateLong, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Store } from "@/types";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";

export default function DashboardPage() {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const client = useQueryClient();
  const { user, abilities } = useAuth();
  const { store } = useStore();
  const { day, zone } = useBusinessDay();
  useMerchantReturn(day, zone);
  const period = { from: day, to: day };
  const money = useMoney();
  const canSell = hasAbility(abilities, "pos.sell");
  const canCatalog = hasAbility(abilities, "catalog.write");

  const daily = useQuery({
    queryKey: ["report", day],
    queryFn: ({ signal }) => api.reports.daily(day, signal),
    enabled: !!day,
    staleTime: 0,
  });
  const recent = useQuery({
    queryKey: ["orders", "recent", day],
    queryFn: ({ signal }) => api.orders.page({ ...period, limit: 5 }, undefined, signal),
    enabled: !!day,
    staleTime: 0,
  });
  const alerts = useQuery({
    queryKey: ["reports", "exceptions", day],
    queryFn: ({ signal }) => api.reports.exceptions(day, signal),
    enabled: !!day,
    staleTime: 0,
  });

  const report = daily.isSuccess && daily.fetchStatus === "idle" && daily.data;
  const exceptions = alerts.isSuccess && alerts.fetchStatus === "idle" ? alerts.data : null;
  const refreshAll = () => {
    void daily.refetch();
    void recent.refetch();
    void alerts.refetch();
    void client.invalidateQueries({ queryKey: ["session"] });
  };

  return (
    <PageContainer>
      <TodayHeader
        key={user?.id + "/" + store?.id}
        day={day}
        canSell={canSell}
        store={
          user?.role === "owner" &&
          store?.questionsAvailable &&
          store.settings?.operations.ownerQuestions
            ? store
            : undefined
        }
      />

      <div className="page-grid">
        {/* Layer 1: Register readiness & open exceptions first per ROUTES.csv */}
        <DrawerReadinessCard zone={zone} />

        {alerts.fetchStatus !== "idle" ? <QueryState query={alerts} /> : alerts.isError ? (
          <section
            aria-label={t("figures.needsReview")}
            className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5"
                style={badgeToneStyle.rose}
              >
                <AlertTriangle />
              </span>
              <div className="min-w-0">
                <p className="text-base font-bold">{t("figures.needsReview")}</p>
                <p className="text-sm text-muted-foreground">{t("common.loadError")}</p>
              </div>
            </div>
            <Button
              variant="outline"
              className="min-h-11 rounded-xl font-semibold"
              onClick={() => void alerts.refetch()}
            >
              <RotateCcw aria-hidden />
              {t("common.retry")}
            </Button>
          </section>
        ) : (
          exceptions &&
          exceptions.counts.total > 0 && (
            <ExceptionInbox
              {...exceptions}
              zone={zone}
              initialLimit={3}
              title={ar ? "يحتاج متابعة الآن" : "Needs attention now"}
            />
          )
        )}

        {/* Layer 2: Today's sales summary */}
        {!report ? (
          <QueryState query={daily} />
        ) : (
          <>
            <div className="space-y-2.5">
              <ReportSummaryGrid summary={report.summary} period={period} live zone={zone} />
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-0.5 text-sm text-muted-foreground">
                <span role="status">
                  {t("figures.updated", { at: formatDateTime(report.asOf, locale, zone) })}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 rounded-xl font-semibold"
                  onClick={refreshAll}
                >
                  <RefreshCw aria-hidden />
                  {t("figures.refresh")}
                </Button>
              </div>
            </div>

            <ProfitStatement summary={report.summary} />

            {report.current?.activeProducts === 0 && (
              <div className="rounded-2xl border border-border/70 bg-card">
                <EmptyState
                  title={t("branch.empty.title")}
                  action={
                    canCatalog ? (
                      <Button asChild className="min-h-11 rounded-xl font-semibold">
                        <Link to="/products">
                          <PackagePlus aria-hidden />
                          {t("branch.empty.cta")}
                        </Link>
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            )}

            {/* Layer 3: Current balances (explicitly separated from today's sales) */}
            {report.current && <Balances current={report.current} />}
          </>
        )}

        {/* Layer 4: Activity detail (recent receipts & top sellers today) */}
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="min-w-0 rounded-2xl border border-border/70 bg-card px-4 pb-3 sm:px-5">
            <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-2">
              <h2 className="text-lg font-bold">{t("dashboard.recentOrders")}</h2>
              {canSell && (
                <Button variant="link" size="sm" className="min-h-11 px-0 font-semibold" asChild>
                  <Link to="/orders" state={{ allDates: true }}>
                    {t("history.showAll")}
                  </Link>
                </Button>
              )}
            </div>
            {!recent.isSuccess || recent.fetchStatus !== "idle" ? (
              <QueryState query={recent} />
            ) : !recent.data.rows.length ? (
              <p className="pb-3 text-sm text-muted-foreground">
                {ar ? "لا توجد فواتير اليوم" : "No receipts yet today"}
              </p>
            ) : (
              <ul className="divide-y">
                {recent.data.rows.map((order) => (
                  <ReportRow
                    key={order.id}
                    to={canSell ? receiptLink({ id: order.id }) : undefined}
                    value={money(order.total)}
                    valueTone={order.total < 0 ? "negative" : "default"}
                    label={
                      <>
                        <bdi className="num font-semibold">{order.receiptNumber}</bdi>
                        <span className="block text-sm text-muted-foreground">
                          {order.status === "voided"
                            ? t("orders.status.voided")
                            : order.refundOfOrderId
                              ? t("history.refund")
                              : order.methods
                                  .map((method) => t(`receipt.method.${method}`))
                                  .join(" + ")}
                        </span>
                      </>
                    }
                  />
                ))}
              </ul>
            )}
          </section>

          {report && (
            <section className="min-w-0 rounded-2xl border border-border/70 bg-card px-4 pb-3 sm:px-5">
              <h2 className="flex min-h-14 items-center text-lg font-bold">
                {t("dashboard.topProducts")}
              </h2>
              {report.topProducts.length === 0 ? (
                <p className="pb-3 text-sm text-muted-foreground">
                  {ar ? "ستظهر المنتجات هنا بعد البيع" : "Sold items will appear here"}
                </p>
              ) : (
                <ol className="divide-y">
                  {report.topProducts.map((product, i) => (
                    <ReportRow
                      key={product.productId ?? i}
                      value={money(product.total)}
                      to={
                        canSell
                          ? receiptLink({ ...period, kind: "posted", productId: product.productId })
                          : undefined
                      }
                      label={
                        <>
                          <bdi className="font-semibold">{catalogName(product, locale)}</bdi>
                          {product.quantity != null && product.unit && (
                            <span className="block text-sm text-muted-foreground">
                              {product.unit === "piece" || product.unit === "box"
                                ? t(`products.unit.${product.unit}`)
                                : t("orders.column.items")}
                              {" · "}
                              <bdi dir="ltr">{formatQuantity(product.quantity, product.unit, locale)}</bdi>
                            </span>
                          )}
                        </>
                      }
                    />
                  ))}
                </ol>
              )}
            </section>
          )}
        </div>
      </div>
    </PageContainer>
  );
}

function loadPanel() {
  return lazy(() =>
    import("./components/ShopQuestions").catch(() => ({ default: QuestionsUnavailable })),
  );
}

function QuestionsUnavailable() {
  const { t } = useI18n();
  return (
    <p role="alert" className="border-t p-4">
      {t("common.loadError")}
    </p>
  );
}

function TodayHeader({
  store,
  day,
  canSell,
}: {
  store?: Store;
  day: string;
  canSell: boolean;
}) {
  const { t, locale } = useI18n();
  const [Panel, setPanel] = useState<ReturnType<typeof loadPanel>>();
  const button = useRef<HTMLButtonElement>(null);

  return (
    <div
      onKeyDown={(event) => {
        if (event.key === "Escape" && Panel) {
          setPanel(undefined);
          button.current?.focus();
        }
      }}
    >
      <PageHeader
        title={t("figures.today")}
        divider={false}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {day && formatDateLong(day, locale)}
            {store && (
              <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
                <bdi className="min-w-0 break-words font-semibold text-foreground">
                  {catalogName(store, locale)}
                </bdi>
                <Button
                  ref={button}
                  variant="ghost"
                  className="min-h-11 rounded-xl px-2.5 text-primary font-semibold"
                  aria-expanded={!!Panel}
                  onClick={() => setPanel(Panel ? undefined : loadPanel())}
                >
                  <MessageSquareText aria-hidden />
                  {t("questions.title")}
                </Button>
              </span>
            )}
          </span>
        }
        actions={
          <>
            <Button variant="outline" className="min-h-11 rounded-xl font-semibold" asChild>
              <Link to="/reports">{t("nav.reports")}</Link>
            </Button>
            {canSell && (
              <Button asChild size="lg" className="min-h-12 rounded-xl px-5 text-base font-semibold">
                <Link to="/pos">
                  <ShoppingCart aria-hidden />
                  {t("history.openPos")}
                </Link>
              </Button>
            )}
          </>
        }
      />
      {Panel && store && (
        <div className="mb-4 rounded-2xl border border-border/70 bg-card sm:mb-6">
          <Suspense fallback={<p role="status" className="p-4">{t("common.loading")}</p>}>
            <Panel key={day + locale} store={store} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
