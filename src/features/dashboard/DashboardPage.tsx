import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateLong, formatDateTime } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { useMoney } from "@/hooks/useMoney";
import { PageContainer, PageHeader, StatTile } from "@/components/PageHeader";
import { ShoppingCart, Receipt, Wallet, TrendingUp, Users, Truck, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { DemoLimitationsCard } from "@/components/DemoLimitationsCard";

export default function DashboardPage() {
  const { t, locale } = useI18n();
  const money = useMoney();

  const { data: report } = useQuery({ queryKey: ["report", "today"], queryFn: () => api.reports.daily() });
  const { data: session } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const { data: orders = [] } = useQuery({ queryKey: ["orders", "recent"], queryFn: () => api.orders.list({ today: true, limit: 6 }) });
  const { data: debt = 0 } = useQuery({ queryKey: ["debts", "outstanding"], queryFn: () => api.customerDebts.totalOutstanding() });
  const { data: bills = [] } = useQuery({ queryKey: ["bills"], queryFn: () => api.supplierBills.list() });
  const { data: lowStock = [] } = useQuery({ queryKey: ["products", "lowStock"], queryFn: () => api.products.lowStock() });

  const unpaidBills = bills.filter((b) => b.status !== "paid");
  const unpaidTotal = unpaidBills.reduce((s, b) => s + b.remainingAmount, 0);

  return (
    <PageContainer>
      <PageHeader
        title={t("dashboard.title")}
        subtitle={formatDateLong(new Date().toISOString(), locale)}
        actions={
          <Button asChild size="lg" className="bg-gradient-primary shadow-glow gap-2">
            <Link to="/pos">
              <ShoppingCart className="h-5 w-5" />
              {t("nav.pos")}
            </Link>
          </Button>
        }
      />

      <DemoLimitationsCard />

      {/* Session banner */}
      <div className="mb-6">
        {session ? (
          <div className="card-elevated p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-s-4 border-s-success">
            <div>
              <div className="text-xs uppercase tracking-wide text-success font-semibold">{t("dashboard.openSession")}</div>
              <div className="text-base font-medium mt-1">
                {t("session.openedAt")}: <span className="num">{formatDateTime(session.openedAt, locale)}</span>
              </div>
              <div className="text-sm text-muted-foreground">
                {t("session.openingFloat")}: <span className="num">{money(session.openingFloat)}</span>
              </div>
            </div>
            <Button asChild variant="outline">
              <Link to="/cash-sessions">{t("nav.cashSessions")}<ArrowLeft className="h-4 w-4 ms-1 rtl:rotate-180" /></Link>
            </Button>
          </div>
        ) : (
          <div className="card-elevated p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-s-4 border-s-accent">
            <div>
              <div className="text-xs uppercase tracking-wide text-accent font-semibold">{t("dashboard.noSession")}</div>
              <div className="text-base font-medium mt-1">{t("dashboard.startSession")}</div>
            </div>
            <Button asChild className="bg-accent text-accent-foreground hover:bg-accent/90">
              <Link to="/cash-sessions">{t("session.open")}</Link>
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 mb-6">
        <StatTile label={t("dashboard.todaySales")} value={money(report?.totalSales ?? 0)} icon={<TrendingUp className="h-5 w-5" />} tone="success" />
        <StatTile label={t("dashboard.todayOrders")} value={String(report?.totalOrders ?? 0)} icon={<ShoppingCart className="h-5 w-5" />} />
        <StatTile label={t("dashboard.todayExpenses")} value={money(report?.totalExpenses ?? 0)} icon={<Receipt className="h-5 w-5" />} tone="warning" />
        <StatTile label={t("dashboard.estimatedProfit")} value={money(report?.estimatedProfit ?? 0)} icon={<Wallet className="h-5 w-5" />} tone="info" />
        <StatTile label={t("dashboard.totalDebt")} value={money(debt)} icon={<Users className="h-5 w-5" />} tone="destructive" />
        <StatTile label={t("dashboard.unpaidBills")} value={money(unpaidTotal)} hint={`${unpaidBills.length} ${t("bills.title")}`} icon={<Truck className="h-5 w-5" />} tone="warning" />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="card-surface p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-lg">{t("dashboard.recentOrders")}</h2>
            <Button asChild variant="ghost" size="sm"><Link to="/reports">{t("nav.reports")}</Link></Button>
          </div>
          {orders.length === 0 ? (
            <div className="text-sm text-muted-foreground py-8 text-center">{t("common.empty")}</div>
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
                    <div className="font-semibold num">{money(o.total)}</div>
                    <div className="text-xs text-muted-foreground">
                      {o.payments.map((p) => t(`pos.${p.method}` as TranslationKey)).join(" + ")}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card-surface p-5">
          <h2 className="font-semibold text-lg mb-4">{t("dashboard.topProducts")}</h2>
          {(report?.topProducts.length ?? 0) === 0 ? (
            <div className="text-sm text-muted-foreground py-8 text-center">{t("common.empty")}</div>
          ) : (
            <div className="space-y-3">
              {report!.topProducts.map((p, i) => (
                <div key={p.productId} className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded-lg bg-primary-soft text-primary flex items-center justify-center text-sm font-bold">{i + 1}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{p.name}</div>
                    <div className="text-xs text-muted-foreground">×<span className="num">{p.quantity}</span></div>
                  </div>
                  <div className="text-sm font-semibold num">{money(p.total)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="card-surface p-5 mt-4">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-lg">{t("dashboard.lowStock")}</h2>
          <Button asChild variant="ghost" size="sm"><Link to="/products">{t("dashboard.viewAll")}</Link></Button>
        </div>
        {lowStock.length === 0 ? (
          <div className="text-sm text-muted-foreground py-4 text-center">{t("dashboard.lowStock.empty")}</div>
        ) : (
          <div className="divide-y">
            {lowStock.slice(0, 5).map((p) => (
              <div key={p.id} className="py-2 flex items-center justify-between text-sm">
                <span className="font-medium">{p.name}</span>
                <span className="num text-destructive font-semibold">{p.stockQty ?? 0}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </PageContainer>
  );
}
