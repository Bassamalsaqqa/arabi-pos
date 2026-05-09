import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Building2, RefreshCw, FileText, ScrollText, TrendingUp, AlertTriangle } from "lucide-react";
import { api } from "@/services/api";
import { useI18n, formatDate, formatMoney } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { AdminShell } from "./AdminShell";
import { StatTile } from "@/components/PageHeader";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";

export default function AdminOverviewPage() {
  const { t, locale } = useI18n();
  const { data: tenants = [] } = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api.admin.listTenants() });
  const { data: subs = [] } = useQuery({ queryKey: ["admin", "subscriptions"], queryFn: () => api.platform.listSubscriptions() });
  const { data: plans = [] } = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.platform.listPlans() });
  const { data: invoices = [] } = useQuery({ queryKey: ["admin", "invoices"], queryFn: () => api.platform.listInvoices() });
  const { data: audit = [] } = useQuery({ queryKey: ["admin", "audit", 10], queryFn: () => api.platform.listAuditLogs({ limit: 10 }) });

  const stats = useMemo(() => {
    const active = subs.filter((s) => s.status === "active").length;
    const trialing = subs.filter((s) => s.status === "trialing").length;
    const pastDue = subs.filter((s) => s.status === "past_due").length;
    const planById = Object.fromEntries(plans.map((p) => [p.id, p]));
    const mrr = subs
      .filter((s) => s.status === "active")
      .reduce((sum, s) => sum + (planById[s.planId]?.monthlyPrice ?? 0), 0);
    const invoicesDue = invoices.filter((i) => i.status === "issued" || i.status === "overdue").length;
    return { active, trialing, pastDue, mrr, invoicesDue };
  }, [subs, plans, invoices]);

  const recentTenants = [...tenants].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 5);

  return (
    <AdminShell>
      <div className="mb-5">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{t("admin.overview.title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">{t("admin.overview.subtitle")}</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatTile label={t("admin.overview.totalTenants")} value={String(tenants.length)} icon={<Building2 className="h-5 w-5" />} />
        <StatTile label={t("admin.overview.activeSubs")} value={String(stats.active)} icon={<RefreshCw className="h-5 w-5" />} tone="success" />
        <StatTile label={t("admin.overview.trialingSubs")} value={String(stats.trialing)} icon={<RefreshCw className="h-5 w-5" />} tone="warning" />
        <StatTile label={t("admin.overview.pastDue")} value={String(stats.pastDue)} icon={<AlertTriangle className="h-5 w-5" />} tone="destructive" />
        <StatTile label={t("admin.overview.mrr")} value={formatMoney(stats.mrr, "ILS", locale)} icon={<TrendingUp className="h-5 w-5" />} tone="primary" />
        <StatTile label={t("admin.overview.invoicesDue")} value={String(stats.invoicesDue)} icon={<FileText className="h-5 w-5" />} tone="info" />
      </div>

      <div className="mb-6 flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm"><Link to="/admin/tenants">{t("admin.nav.tenants")}</Link></Button>
        <Button asChild variant="outline" size="sm"><Link to="/admin/plans">{t("admin.nav.plans")}</Link></Button>
        <Button asChild variant="outline" size="sm"><Link to="/admin/subscriptions">{t("admin.nav.subscriptions")}</Link></Button>
        <Button asChild variant="outline" size="sm"><Link to="/admin/invoices">{t("admin.nav.invoices")}</Link></Button>
        <Button asChild variant="outline" size="sm"><Link to="/admin/audit">{t("admin.nav.audit")}</Link></Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="surface-panel overflow-hidden">
          <div className="px-4 py-3 border-b font-semibold text-sm flex items-center justify-between">
            <span>{t("admin.overview.recentTenants")}</span>
            <Link to="/admin/tenants" className="text-xs text-primary hover:underline">{t("dashboard.viewAll")}</Link>
          </div>
          <table className="data-table text-sm">
            <tbody className="divide-y">
              {recentTenants.map((tn) => (
                <tr key={tn.id}>
                  <td className="p-3">
                    <div className="font-medium">{tn.name}</div>
                    <div className="text-xs text-muted-foreground" dir="ltr">{tn.companyCode}</div>
                  </td>
                  <td className="p-3 text-end text-xs text-muted-foreground num">{formatDate(tn.createdAt, locale)}</td>
                </tr>
              ))}
              {recentTenants.length === 0 && (
                <tr><td className="p-6 text-center text-muted-foreground text-sm">{t("common.empty")}</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="surface-panel overflow-hidden">
          <div className="px-4 py-3 border-b font-semibold text-sm flex items-center justify-between">
            <span>{t("admin.overview.recentAudit")}</span>
            <Link to="/admin/audit" className="text-xs text-primary hover:underline">{t("dashboard.viewAll")}</Link>
          </div>
          <ul className="divide-y">
            {audit.map((log) => (
              <li key={log.id} className="px-4 py-2.5 text-sm flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium">
                    <StatusPill tone="neutral">{t(`admin.audit.action.${log.action}` as TranslationKey)}</StatusPill>
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 truncate">{log.message}</div>
                </div>
                <div className="text-xs text-muted-foreground num shrink-0">{formatDate(log.createdAt, locale)}</div>
              </li>
            ))}
            {audit.length === 0 && <li className="p-6 text-center text-muted-foreground text-sm">{t("common.empty")}</li>}
          </ul>
        </div>
      </div>
    </AdminShell>
  );
}
