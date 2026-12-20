import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateLong, formatDateTime } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { useMoney } from "@/hooks/useMoney";
import { PageContainer, PageHeader, StatTile, EmptyState } from "@/components/PageHeader";
import { ShoppingCart, Receipt, Wallet, TrendingUp, Users, Truck, ArrowLeft, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Link, useNavigate } from "react-router-dom";
import { DemoLimitationsCard } from "@/components/DemoLimitationsCard";
import { StatusPill } from "@/components/StatusPill";
import { Money } from "@/components/Money";

export default function DashboardPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const navigate = useNavigate();

  const { data: report } = useQuery({ queryKey: ["report", "today"], queryFn: () => api.reports.daily() });
  const { data: session } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const { data: orders = [] } = useQuery({ queryKey: ["orders", "recent"], queryFn: () => api.orders.list({ today: true, limit: 6 }) });
  const { data: debt = 0 } = useQuery({ queryKey: ["debts", "outstanding"], queryFn: () => api.customerDebts.totalOutstanding() });
  const { data: bills = [] } = useQuery({ queryKey: ["bills"], queryFn: () => api.supplierBills.list() });
  const { data: lowStock = [] } = useQuery({ queryKey: ["products", "lowStock"], queryFn: () => api.products.lowStock() });
  const { data: allProducts = [] } = useQuery({ queryKey: ["products", "all-count"], queryFn: () => api.products.list({}) });

  const unpaidBills = bills.filter((b) => b.status !== "paid");
  const unpaidTotal = unpaidBills.reduce((s, b) => s + b.remainingAmount, 0);

  return (
    <PageContainer>
      <PageHeader
        eyebrow={t("dashboard.title")}
        title={t("dashboard.title")}
        subtitle={formatDateLong(new Date().toISOString(), locale)}
        actions={
          <AnimatedButton variant="sweep" size="lg" onClick={() => navigate("/pos")}>
            <ShoppingCart className="h-5 w-5 inline-block me-2 align-[-3px]" aria-hidden="true" />
            {t("nav.pos")}
          </AnimatedButton>
        }
      />

      <DemoLimitationsCard />

      {allProducts.length === 0 && (
        <div className="surface-panel p-4 mb-4 flex items-start gap-3 border-s-4 border-s-[hsl(var(--warning))]">
          <Package className="h-5 w-5 text-muted-foreground mt-0.5 shrink-0" />
          <div className="flex-1">
            <div className="font-semibold">{t("branch.empty.title")}</div>
            <div className="text-sm text-muted-foreground">{t("branch.empty.setupCard")}</div>
          </div>
          <Button asChild size="sm" variant="outline"><Link to="/products">{t("branch.empty.cta")}</Link></Button>
        </div>
      )}

      {/* Session banner */}
      <section className="mb-6">
        <div className="section-label mb-2">{t("nav.cashSessions")}</div>
        {session ? (
          <div className="surface-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-s-4 border-s-[hsl(var(--success))]">
            <div className="flex items-start gap-3">
              <StatusPill tone="success">{t("dashboard.openSession")}</StatusPill>
              <div>
                <div className="text-sm font-medium">
                  {t("session.openedAt")}: <span className="num">{formatDateTime(session.openedAt, locale)}</span>
                </div>
                {session.openingFloat != null && <div className="text-sm text-muted-foreground">
                  {t("session.openingFloat")} <Money value={session.openingFloat} />
                </div>}
              </div>
            </div>
            <Button asChild variant="outline">
              <Link to="/cash-sessions">{t("nav.cashSessions")}<ArrowLeft className="h-4 w-4 ms-1 rtl:rotate-180" /></Link>
            </Button>
          </div>
        ) : (
          <div className="surface-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-s-4 border-s-[hsl(var(--warning))]">
            <div className="flex items-start gap-3">
              <StatusPill tone="warning">{t("dashboard.noSession")}</StatusPill>
              <div className="text-sm font-medium">{t("dashboard.startSession")}</div>
            </div>
            <AnimatedButton variant="flip" onClick={() => navigate("/cash-sessions")} doneLabel={t("session.open")}>
              {t("session.open")}
            </AnimatedButton>
          </div>
        )}
      </section>

      <section className="mb-6">
        <div className="section-label mb-2">{t("dashboard.todaySales")}</div>
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          <StatTile label={t("dashboard.todaySales")} value={money(report?.totalSales ?? 0)} icon={<TrendingUp className="h-5 w-5" />} tone="success" />
          <StatTile label={t("dashboard.todayOrders")} value={String(report?.totalOrders ?? 0)} icon={<ShoppingCart className="h-5 w-5" />} tone="primary" />
          <StatTile label={t("dashboard.todayExpenses")} value={money(report?.totalExpenses ?? 0)} icon={<Receipt className="h-5 w-5" />} tone="warning" />
          <StatTile label={t("dashboard.estimatedProfit")} value={money(report?.estimatedProfit ?? 0)} icon={<Wallet className="h-5 w-5" />} tone="info" />
          <StatTile label={t("dashboard.totalDebt")} value={money(debt)} icon={<Users className="h-5 w-5" />} tone="destructive" />
          <StatTile label={t("dashboard.unpaidBills")} value={money(unpaidTotal)} hint={`${unpaidBills.length} ${t("bills.title")}`} icon={<Truck className="h-5 w-5" />} tone="warning" />
        </div>
      </section>

      <section className="grid lg:grid-cols-3 gap-4">
        <div className="surface-panel p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="section-label">{t("dashboard.recentOrders")}</div>
              <h2 className="font-semibold text-lg mt-0.5">{t("dashboard.recentOrders")}</h2>
            </div>
            <Button asChild variant="ghost" size="sm"><Link to="/reports">{t("nav.reports")}</Link></Button>
          </div>
          {orders.length === 0 ? (
            <EmptyState title={t("common.empty")} icon={<Receipt className="h-5 w-5" />} />
          ) : (
            <div className="divide-y">
              {orders.map((o) => (
                <div key={o.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {o.items.map((i) => i.name).slice(0, 2).join(" • ")}
                      {o.items.length > 2 && ` +${o.items.length - 2}`}
                    </div>
                    <div className="text-xs text-muted-foreground num">{formatDateTime(o.createdAt, locale)}</div>
                  </div>
                  <div className="text-end">
                    <Money value={o.total} variant="pill" />
                    <div className="text-xs text-muted-foreground mt-1">
                      {o.payments.map((p) => t(`pos.${p.method}` as TranslationKey)).join(" + ")}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="surface-panel p-5">
          <div className="section-label">{t("dashboard.topProducts")}</div>
          <h2 className="font-semibold text-lg mt-0.5 mb-4">{t("dashboard.topProducts")}</h2>
          {(report?.topProducts.length ?? 0) === 0 ? (
            <EmptyState title={t("common.empty")} icon={<Package className="h-5 w-5" />} />
          ) : (
            <div className="space-y-3">
              {report!.topProducts.map((p, i) => (
                <div key={p.productId} className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded-lg bg-primary-soft text-primary flex items-center justify-center text-sm font-bold">{i + 1}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{p.name}</div>
                    <div className="text-xs text-muted-foreground">×<span className="num">{p.quantity}</span></div>
                  </div>
                  <Money value={p.total} className="text-sm font-semibold" />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="surface-panel p-5 mt-4 border-s-4 border-s-[hsl(var(--warning))]">
        <div className="flex items-center justify-between mb-4">
          <div>
            <div className="section-label">{t("dashboard.lowStock")}</div>
            <h2 className="font-semibold text-lg mt-0.5">{t("dashboard.lowStock")}</h2>
          </div>
          <Button asChild variant="ghost" size="sm"><Link to="/products">{t("dashboard.viewAll")}</Link></Button>
        </div>
        {lowStock.length === 0 ? (
          <div className="text-sm text-muted-foreground py-4 text-center">{t("dashboard.lowStock.empty")}</div>
        ) : (
          <div className="divide-y">
            {lowStock.slice(0, 5).map((p) => {
              const qty = p.stockQty ?? 0;
              const tone = qty <= 0 ? "danger" : "warning";
              return (
                <div key={p.id} className="py-2 flex items-center justify-between text-sm">
                  <span className="font-medium">{p.name}</span>
                  <StatusPill tone={tone}>
                    <span className="num">{qty}</span>
                  </StatusPill>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </PageContainer>
  );
}
