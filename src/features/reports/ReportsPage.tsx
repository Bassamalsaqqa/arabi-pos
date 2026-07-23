import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/services/api";
import { useI18n, formatDate } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { PageContainer, PageHeader, StatTile } from "@/components/PageHeader";
import { Coins, CreditCard, UserCheck, Receipt, TrendingUp, ShoppingCart, FileDown, Printer, Ban, RotateCcw, Truck, AlertCircle, Users, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";

export default function ReportsPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const { data: report } = useQuery({
    queryKey: ["report", date],
    queryFn: () => api.reports.daily(new Date(date)),
  });
  const { data: orders = [] } = useQuery({ queryKey: ["orders", "all"], queryFn: () => api.orders.list() });
  const { data: bills = [] } = useQuery({ queryKey: ["bills"], queryFn: () => api.supplierBills.list() });
  const { data: customers = [] } = useQuery({ queryKey: ["customers"], queryFn: () => api.customerDebts.listCustomers() });
  const { data: lowStock = [] } = useQuery({ queryKey: ["products", "lowStock"], queryFn: () => api.products.lowStock() });

  const refundsCount = orders.filter((o) => o.refundOfOrderId).length;
  const refundsTotal = orders.filter((o) => o.refundOfOrderId).reduce((s, o) => s + Math.abs(o.total), 0);
  const voidsCount = orders.filter((o) => o.status === "voided").length;
  const payable = bills.reduce((s, b) => s + b.remainingAmount, 0);
  const customerDebts = customers.reduce((s, c) => s + c.totalDebt, 0);

  const exportCsv = async () => {
    try {
      const exported = await api.reports.csv(new Date(date));
      const url = URL.createObjectURL(new Blob([exported.content], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = exported.filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("common.error"));
    }
  };

  const placeholderExport = () => toast(t("reports.export.mock"));

  return (
    <PageContainer>
      <PageHeader
        title={t("reports.title")}
        subtitle={formatDate(new Date(date).toISOString(), locale)}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
            <AnimatedButton variant="iconSwap" size="sm" onClick={exportCsv} icon={<FileDown className="h-4 w-4" />}>{t("reports.export.csv")}</AnimatedButton>
            <AnimatedButton variant="iconSwap" size="sm" onClick={placeholderExport} icon={<FileText className="h-4 w-4" />}>{t("reports.export.pdf")}</AnimatedButton>
            <AnimatedButton variant="iconSwap" size="sm" onClick={placeholderExport} icon={<Printer className="h-4 w-4" />}>{t("reports.export.print")}</AnimatedButton>
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <StatTile label={t("dashboard.todaySales")} value={money(report?.totalSales ?? 0)} icon={<TrendingUp className="h-4 w-4" />} tone="success" />
        <StatTile label={t("dashboard.todayOrders")} value={String(report?.totalOrders ?? 0)} icon={<ShoppingCart className="h-4 w-4" />} />
        <StatTile label={t("dashboard.todayExpenses")} value={money(report?.totalExpenses ?? 0)} icon={<Receipt className="h-4 w-4" />} tone="warning" />
        <StatTile label={t("reports.profit")} value={money(report?.estimatedProfit ?? 0)} hint={t("reports.profitNote")} icon={<TrendingUp className="h-4 w-4" />} tone="info" />
      </div>

      {(report?.discountBreakdown.length ?? 0) > 0 && (
        <div className="surface-panel p-5 mt-4">
          <div className="section-label mb-3">{locale === "ar" ? "الخصومات حسب السبب" : "Discounts by reason"}</div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {report!.discountBreakdown.map((row) => (
              <div key={row.reasonCode} className="flex items-center justify-between rounded-lg border p-3 text-sm">
                <span>{t(`discount.reason.${row.reasonCode}` as "discount.reason.promotion")}</span>
                <span className="font-semibold num">{money(row.amount)} · {row.count}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="surface-panel p-5">
          <div className="section-label mb-3">{t("reports.byPayment")}</div>
          <div className="space-y-2">
            <PayRow icon={<Coins className="h-4 w-4" />} label={t("pos.cash")} value={money(report?.totalCash ?? 0)} tone="success" />
            <PayRow icon={<CreditCard className="h-4 w-4" />} label={t("pos.card")} value={money(report?.totalCard ?? 0)} tone="info" />
            <PayRow icon={<UserCheck className="h-4 w-4" />} label={t("pos.debt")} value={money(report?.totalDebt ?? 0)} tone="warning" />
          </div>
          <div className="mt-4 pt-4 border-t flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{t("common.discount")}</span>
            <span className="font-semibold num money">{money(report?.totalDiscount ?? 0)}</span>
          </div>
        </div>

        <div className="surface-panel p-5">
          <div className="section-label mb-3">{t("dashboard.topProducts")}</div>
          {(report?.topProducts.length ?? 0) === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-8">{t("common.empty")}</div>
          ) : (
            <div className="space-y-2">
              {report!.topProducts.map((p, i) => (
                <div key={p.productId} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/40">
                  <div className="h-8 w-8 rounded-lg bg-primary-soft text-primary flex items-center justify-center text-sm font-bold">{i + 1}</div>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm truncate">{p.name}</div>
                    <div className="text-xs text-muted-foreground">×<span className="num">{p.quantity}</span></div>
                  </div>
                  <div className="font-semibold num money">{money(p.total)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-6">
        <StatTile label={t("reports.refunds")} value={`${refundsCount} · ${money(refundsTotal)}`} icon={<RotateCcw className="h-4 w-4" />} tone="destructive" />
        <StatTile label={t("reports.voids")} value={String(voidsCount)} icon={<Ban className="h-4 w-4" />} tone="warning" />
        <StatTile label={t("reports.suppliersPayable")} value={money(payable)} icon={<Truck className="h-4 w-4" />} tone="warning" />
        <StatTile label={t("dashboard.totalDebt")} value={money(customerDebts)} icon={<Users className="h-4 w-4" />} tone="destructive" />
        <StatTile label={t("reports.lowStockCount")} value={String(lowStock.length)} icon={<AlertCircle className="h-4 w-4" />} tone="warning" />
      </div>
    </PageContainer>
  );
}

function PayRow({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: "success" | "info" | "warning" }) {
  const cls: Record<string, string> = {
    success: "bg-success/15 text-success",
    info: "bg-info/15 text-info",
    warning: "bg-accent-soft text-accent",
  };
  return (
    <div className="flex items-center gap-3 p-3 rounded-xl bg-muted/40">
      <div className={`h-9 w-9 rounded-lg flex items-center justify-center ${cls[tone]}`}>{icon}</div>
      <div className="flex-1 text-sm font-medium">{label}</div>
      <div className="font-semibold num">{value}</div>
    </div>
  );
}
