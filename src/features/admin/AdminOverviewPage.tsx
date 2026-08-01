import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Building2, RefreshCw, FileText, ScrollText, TrendingUp, AlertTriangle, Layers, ArrowRight, LayoutDashboard } from "lucide-react";
import { api } from "@/services/api";
import { useI18n, formatDate, formatDateTime, formatMoney } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { AdminShell } from "./AdminShell";
import { StatTile } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AdminPageHeader, MicroStat, TenantAvatar, ActionGlyph } from "./components/AdminBits";

export default function AdminOverviewPage() {
  const { t, locale } = useI18n();
  const { data: tenants = [] } = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api.admin.listTenants() });
  const { data: subs = [] } = useQuery({ queryKey: ["admin", "subscriptions"], queryFn: () => api.platform.listSubscriptions() });
  const { data: plans = [] } = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.platform.listPlans() });
  const { data: invoices = [] } = useQuery({ queryKey: ["admin", "invoices"], queryFn: () => api.platform.listInvoices() });
  const { data: audit = [] } = useQuery({ queryKey: ["admin", "audit", 8], queryFn: () => api.platform.listAuditLogs({ limit: 8 }) });

  const stats = useMemo(() => {
    const active = subs.filter((s) => s.status === "active").length;
    const trialing = subs.filter((s) => s.status === "trialing").length;
    const pastDue = subs.filter((s) => s.status === "past_due" || s.status === "suspended").length;
    const planById = Object.fromEntries(plans.map((p) => [p.id, p]));
    const mrr = subs
      .filter((s) => s.status === "active")
      .reduce((sum, s) => sum + (planById[s.planId]?.monthlyPrice ?? 0), 0);
    const invoicesDue = invoices.filter((i) => i.status === "issued" || i.status === "overdue").length;
    const overdueAmount = invoices.filter((i) => i.status === "overdue").reduce((sum, invoice) => sum + invoice.amount, 0);
    const attentionCutoff = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const trialsEndingSoon = subs.filter((subscription) => subscription.status === "trialing" && subscription.trialEndsAt && new Date(subscription.trialEndsAt).getTime() <= attentionCutoff).length;
    const planCounts = plans.map((p) => ({ plan: p, count: tenants.filter((tn) => tn.plan === p.code).length }));
    const planTotal = Math.max(1, planCounts.reduce((s, x) => s + x.count, 0));
    return { active, trialing, pastDue, mrr, invoicesDue, overdueAmount, trialsEndingSoon, planCounts, planTotal };
  }, [subs, plans, invoices, tenants]);

  const recentTenants = [...tenants].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 5);

  const QUICK = [
    { to: "/admin/tenants", label: t("admin.nav.tenants"), icon: <Building2 className="h-5 w-5" />, hint: `${tenants.length}` },
    { to: "/admin/plans", label: t("admin.nav.plans"), icon: <Layers className="h-5 w-5" />, hint: `${plans.length}` },
    { to: "/admin/subscriptions", label: t("admin.nav.subscriptions"), icon: <RefreshCw className="h-5 w-5" />, hint: `${subs.length}` },
    { to: "/admin/invoices", label: t("admin.nav.invoices"), icon: <FileText className="h-5 w-5" />, hint: `${invoices.length}` },
    { to: "/admin/audit", label: t("admin.nav.audit"), icon: <ScrollText className="h-5 w-5" />, hint: `${audit.length}` },
  ];

  return (
    <AdminShell>
      <AdminPageHeader
        eyebrow={t("admin.subtitle")}
        title={t("admin.overview.title")}
        subtitle={t("admin.overview.subtitle")}
        icon={<LayoutDashboard className="h-6 w-6" />}
        stats={
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <MicroStat tone="default" label={t("admin.overview.totalTenants")} value={String(tenants.length)} />
            <MicroStat tone="success" label={t("admin.overview.activeSubs")} value={String(stats.active)} />
            <MicroStat tone="warning" label={t("admin.overview.trialingSubs")} value={String(stats.trialing)} />
            <MicroStat tone="danger" label={t("admin.overview.pastDue")} value={String(stats.pastDue)} />
          </div>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatTile label={t("admin.overview.mrr")} value={formatMoney(stats.mrr, "ILS", locale)} icon={<TrendingUp className="h-5 w-5" />} tone="primary" hint={t("admin.plans.monthly")} />
        <StatTile label={t("admin.overview.invoicesDue")} value={String(stats.invoicesDue)} icon={<FileText className="h-5 w-5" />} tone="info" />
        <StatTile label={t("admin.overview.activeSubs")} value={String(stats.active)} icon={<RefreshCw className="h-5 w-5" />} tone="success" />
        <StatTile label={t("admin.overview.pastDue")} value={String(stats.pastDue)} icon={<AlertTriangle className="h-5 w-5" />} tone="destructive" />
      </div>

      {(stats.pastDue > 0 || stats.overdueAmount > 0 || stats.trialsEndingSoon > 0) && (
        <div className="mb-6 border-s-4 border-[hsl(var(--warning))] bg-[hsl(var(--warning-soft))] px-4 py-3">
          <div className="mb-2 flex items-center gap-2 font-semibold text-[hsl(var(--warning-foreground))]"><AlertTriangle className="h-4 w-4" />{t("admin.overview.attention")}</div>
          <div className="grid gap-2 text-sm sm:grid-cols-3">
            <Link to="/admin/subscriptions" className="hover:underline">{t("admin.overview.problemSubscriptions")}: <span className="num font-semibold">{stats.pastDue}</span></Link>
            <Link to="/admin/invoices" className="hover:underline">{t("admin.overview.overdueAmount")}: <span className="num font-semibold">{formatMoney(stats.overdueAmount, "ILS", locale)}</span></Link>
            <Link to="/admin/subscriptions" className="hover:underline">{t("admin.overview.trialsEndingSoon")}: <span className="num font-semibold">{stats.trialsEndingSoon}</span></Link>
          </div>
        </div>
      )}

      {/* Quick links */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
        {QUICK.map((q) => (
          <Link
            key={q.to}
            to={q.to}
            className="card-surface p-4 flex items-center gap-3 hover-scale transition-shadow hover:shadow-md group"
          >
            <span className="h-10 w-10 rounded-xl bg-primary-soft text-primary flex items-center justify-center">
              {q.icon}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{q.label}</div>
              <div className="text-xs text-muted-foreground num">{q.hint}</div>
            </div>
            <ArrowRight className="h-4 w-4 ms-auto text-muted-foreground rtl:rotate-180 group-hover:text-primary transition-colors" />
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        {/* Plan distribution */}
        <div className="card-surface p-5 lg:col-span-1">
          <div className="flex items-center gap-2 mb-4">
            <Layers className="h-4 w-4 text-primary" />
            <span className="font-semibold text-sm">{t("admin.nav.plans")}</span>
          </div>
          <div className="space-y-3">
            {stats.planCounts.map(({ plan, count }) => {
              const pct = Math.round((count / stats.planTotal) * 100);
              return (
                <div key={plan.id}>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-medium">{locale === "ar" ? plan.nameAr : plan.name}</span>
                    <span className="text-muted-foreground num">{count} · {pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct}%`, background: "var(--gradient-primary)" }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Recent tenants */}
        <div className="surface-panel overflow-hidden lg:col-span-2">
          <div className="px-4 py-3 border-b font-semibold text-sm flex items-center justify-between">
            <span className="flex items-center gap-2"><Building2 className="h-4 w-4 text-primary" />{t("admin.overview.recentTenants")}</span>
            <Link to="/admin/tenants" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
              {t("dashboard.viewAll")} <ArrowRight className="h-3 w-3 rtl:rotate-180" />
            </Link>
          </div>
          <ul className="divide-y">
            {recentTenants.map((tn) => (
              <li key={tn.id} className="px-4 py-3 flex items-center gap-3">
                <TenantAvatar name={tn.name} />
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">{tn.name}</div>
                  <div className="text-xs text-muted-foreground" dir="ltr">{tn.companyCode}</div>
                </div>
                <div className="text-end">
                  <div className="text-xs text-primary/80 font-semibold">{t(`admin.plan.${tn.plan}` as TranslationKey)}</div>
                  <div className="text-[11px] text-muted-foreground num">{formatDate(tn.createdAt, locale)}</div>
                </div>
              </li>
            ))}
            {recentTenants.length === 0 && (
              <li className="p-8 text-center text-muted-foreground text-sm">{t("common.empty")}</li>
            )}
          </ul>
        </div>
      </div>

      {/* Recent audit timeline */}
      <div className="surface-panel overflow-hidden">
        <div className="px-4 py-3 border-b font-semibold text-sm flex items-center justify-between">
          <span className="flex items-center gap-2"><ScrollText className="h-4 w-4 text-primary" />{t("admin.overview.recentAudit")}</span>
          <Link to="/admin/audit" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
            {t("dashboard.viewAll")} <ArrowRight className="h-3 w-3 rtl:rotate-180" />
          </Link>
        </div>
        <ul className="divide-y">
          {audit.map((log) => (
            <li key={log.id} className="px-4 py-3 flex items-start gap-3">
              <ActionGlyph action={log.action} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{t(`admin.audit.action.${log.action}` as TranslationKey)}</div>
                {locale === "en" && <div className="text-xs text-muted-foreground truncate">{log.message}</div>}
              </div>
              <div className="text-[11px] text-muted-foreground num shrink-0">{formatDateTime(log.createdAt, locale)}</div>
            </li>
          ))}
          {audit.length === 0 && <li className="p-8 text-center text-muted-foreground text-sm">{t("common.empty")}</li>}
        </ul>
      </div>
    </AdminShell>
  );
}
