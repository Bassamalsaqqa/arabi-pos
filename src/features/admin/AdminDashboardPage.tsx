import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDate, formatDateTime, formatMoney } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Search, Store as StoreIcon, Users, TrendingUp, Info, ExternalLink, Plus, Pencil, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import type { Tenant } from "@/types";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { FilterBar } from "@/components/PageHeader";
import { CreateTenantSheet, EditTenantSheet, AddBranchSheet } from "./components/TenantForms";
import { PLAN_LIMITS } from "@/services/api/admin";
import { AdminShell } from "./AdminShell";
import { AdminPageHeader, MicroStat } from "./components/AdminBits";

const PLAN_TONE: Record<Tenant["plan"], StatusPillTone> = {
  trial: "neutral",
  basic: "info",
  pro: "primary",
};

const STATUS_TONE: Record<Tenant["status"], StatusPillTone> = {
  active: "success",
  trial: "warning",
  suspended: "danger",
};


function StatCard({ label, value, icon, tone = "default" }: { label: string; value: string; icon: React.ReactNode; tone?: "default" | "success" | "warning" }) {
  const toneCls: Record<string, string> = {
    default: "bg-primary-soft text-primary",
    success: "bg-success/15 text-success",
    warning: "bg-accent-soft text-accent",
  };
  return (
    <div className="card-surface p-5">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="text-sm text-muted-foreground font-medium">{label}</div>
        <div className={`h-9 w-9 rounded-xl flex items-center justify-center ${toneCls[tone]}`}>{icon}</div>
      </div>
      <div className="text-2xl sm:text-3xl font-bold num">{value}</div>
    </div>
  );
}

function PlanBadge({ plan }: { plan: Tenant["plan"] }) {
  const { t } = useI18n();
  return <StatusPill tone={PLAN_TONE[plan]}>{t(`admin.plan.${plan}` as TranslationKey)}</StatusPill>;
}

function StatusBadge({ status }: { status: Tenant["status"] }) {
  const { t } = useI18n();
  const labelKey: Record<Tenant["status"], TranslationKey> = {
    active: "admin.tenants.active",
    trial: "admin.tenants.trial",
    suspended: "admin.tenants.suspended",
  };
  return <StatusPill tone={STATUS_TONE[status]}>{t(labelKey[status])}</StatusPill>;
}

export default function AdminDashboardPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { data: tenants = [] } = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api.admin.listTenants() });
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState<"all" | Tenant["plan"]>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | Tenant["status"]>("all");
  const [detail, setDetail] = useState<Tenant | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [addBranchOpen, setAddBranchOpen] = useState(false);

  // Refresh detail object when tenants list updates
  const detailLive = detail ? tenants.find((tn) => tn.id === detail.id) ?? detail : null;

  const { data: branches = [] } = useQuery({
    queryKey: ["admin", "tenant-branch-stats", detailLive?.id],
    queryFn: () => api.admin.listTenantBranchStats(detailLive!.id),
    enabled: !!detailLive,
  });

  const { data: subscription = null } = useQuery({
    queryKey: ["admin", "subscription", detailLive?.id],
    queryFn: () => api.platform.getSubscriptionByTenant(detailLive!.id),
    enabled: !!detailLive,
  });
  const { data: tenantInvoices = [] } = useQuery({
    queryKey: ["admin", "tenant-invoices", detailLive?.id],
    queryFn: () => api.platform.getInvoicesForTenant(detailLive!.id),
    enabled: !!detailLive,
  });
  const { data: tenantAudit = [] } = useQuery({
    queryKey: ["admin", "tenant-audit", detailLive?.id],
    queryFn: () => api.platform.listAuditLogs({ targetId: detailLive!.id, limit: 3 }),
    enabled: !!detailLive,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((tn) => {
      if (planFilter !== "all" && tn.plan !== planFilter) return false;
      if (statusFilter !== "all" && tn.status !== statusFilter) return false;
      if (!q) return true;
      return (
        tn.name.toLowerCase().includes(q) ||
        tn.ownerName.toLowerCase().includes(q) ||
        tn.ownerEmail.toLowerCase().includes(q) ||
        tn.city.toLowerCase().includes(q)
      );
    });
  }, [tenants, search, planFilter, statusFilter]);

  const stats = useMemo(() => {
    const active = tenants.filter((t) => t.status === "active").length;
    const trial = tenants.filter((t) => t.status === "trial").length;
    const suspended = tenants.filter((t) => t.status === "suspended").length;
    const mrr = tenants.reduce((s, t) => s + t.monthlyRevenue, 0);
    const users = tenants.reduce((s, t) => s + t.usersCount, 0);
    return { active, trial, suspended, mrr, users };
  }, [tenants]);

  const toggleMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: Tenant["status"] }) =>
      api.admin.setTenantStatus(id, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "tenants"] }),
  });

  return (
    <AdminShell>
      <AdminPageHeader
        eyebrow={t("admin.nav.tenants")}
        title={t("admin.tenants")}
        subtitle={t("admin.demoBanner")}
        icon={<StoreIcon className="h-6 w-6" />}
        actions={
          <AnimatedButton variant="shine" onClick={() => setCreateOpen(true)}>
            {t("admin.createCompany")}
          </AnimatedButton>
        }
        stats={
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <MicroStat tone="default" label={t("admin.tenants.total")} value={String(tenants.length)} />
            <MicroStat tone="success" label={t("admin.tenants.active")} value={String(stats.active)} />
            <MicroStat tone="warning" label={t("admin.tenants.trial")} value={String(stats.trial)} />
            <MicroStat tone="danger" label={t("admin.tenants.suspended")} value={String(stats.suspended)} />
          </div>
        }
      />
      <div>

        <FilterBar>
          <div className="relative flex-1">
            <Search className="absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("common.search")} className="ps-9" />
          </div>
          <Select value={planFilter} onValueChange={(v) => setPlanFilter(v as typeof planFilter)}>
            <SelectTrigger className="md:w-44"><SelectValue placeholder={t("admin.filters.plan")} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("common.all")}</SelectItem>
              <SelectItem value="trial">{t("admin.plan.trial")}</SelectItem>
              <SelectItem value="basic">{t("admin.plan.basic")}</SelectItem>
              <SelectItem value="pro">{t("admin.plan.pro")}</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
            <SelectTrigger className="md:w-44"><SelectValue placeholder={t("admin.filters.status")} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("common.all")}</SelectItem>
              <SelectItem value="active">{t("admin.tenants.active")}</SelectItem>
              <SelectItem value="trial">{t("admin.tenants.trial")}</SelectItem>
              <SelectItem value="suspended">{t("admin.tenants.suspended")}</SelectItem>
            </SelectContent>
          </Select>
          <AnimatedButton variant="sweep" onClick={() => setCreateOpen(true)}>
            {t("admin.createCompany")}
          </AnimatedButton>
        </FilterBar>

        <div className="surface-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="data-table min-w-[1080px] table-fixed">
              <colgroup><col className="w-[22%]" /><col className="w-[18%]" /><col className="w-[13%]" /><col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[12%]" /><col className="w-[15%]" /></colgroup>
              <thead>
                <tr>
                  <th className="text-start p-3">{t("admin.tenants")}</th>
                  <th className="text-start p-3 hidden md:table-cell">{t("admin.owner")}</th>
                  <th className="text-start p-3">{t("admin.tenants.usage")}</th>
                  <th className="text-center p-3">{t("admin.plan")}</th>
                  <th className="text-center p-3">{t("common.status")}</th>
                  <th className="text-end p-3">{t("admin.mrr")}</th>
                  <th className="text-end p-3">{t("admin.joinedAt")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((tn) => (
                  <tr key={tn.id} className="hover:bg-muted/30 cursor-pointer" onClick={() => setDetail(tn)}>
                    <td className="p-3">
                      <div className="font-semibold truncate">{locale === "ar" && tn.nameAr ? tn.nameAr : tn.name}</div>
                      <div className="text-xs text-muted-foreground truncate" dir="ltr">{tn.companyCode}</div>
                    </td>
                    <td className="p-3"><div className="font-medium truncate">{tn.ownerName}</div><div className="text-xs text-muted-foreground truncate" dir="ltr">{tn.ownerEmail}</div></td>
                    <td className="p-3 text-xs"><div>{t("admin.branches")}: <span className="num font-semibold">{tn.branchesCount}</span></div><div className="text-muted-foreground">{t("admin.usersCount")}: <span className="num">{tn.usersCount}</span></div></td>
                    <td className="p-3 text-center"><PlanBadge plan={tn.plan} /></td>
                    <td className="p-3 text-center"><StatusBadge status={tn.status} /></td>
                    <td className="p-3 text-end font-semibold num">{formatMoney(tn.monthlyRevenue, "ILS", locale)}</td>
                    <td className="p-3 text-end" onClick={(e) => e.stopPropagation()}><div className="num text-xs text-muted-foreground">{formatDate(tn.createdAt, locale)}</div>
                      {tn.status === "suspended" ? (
                        <Button size="sm" variant="outline" onClick={() => toggleMut.mutate({ id: tn.id, status: "active" })}>{t("admin.activate")}</Button>
                      ) : (
                        <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => toggleMut.mutate({ id: tn.id, status: "suspended" })}>{t("admin.suspend")}</Button>
                      )}
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={7} className="p-10 text-center text-muted-foreground text-sm">{t("common.empty")}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <Sheet open={!!detailLive} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle>{t("admin.tenantDetails")}</SheetTitle></SheetHeader>
          {detailLive && (
            <div className="mt-6 space-y-5 text-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-base">{detailLive.name}</div>
                  {detailLive.nameAr && <div className="text-xs text-muted-foreground" dir="rtl">{detailLive.nameAr}</div>}
                  <div className="text-xs text-muted-foreground mt-1" dir="ltr">{detailLive.companyCode}</div>
                </div>
                <Button size="sm" variant="outline" className="gap-2" onClick={() => setEditOpen(true)}>
                  <Pencil className="h-3.5 w-3.5" />
                  {t("admin.editCompany")}
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <DetailItem label={t("admin.owner")} value={detailLive.ownerName} />
                <DetailItem label={t("admin.city")} value={detailLive.city || "—"} />
                <DetailItem label={t("admin.email")} value={detailLive.ownerEmail || "—"} ltr />
                <DetailItem label={t("admin.joinedAt")} value={formatDate(detailLive.createdAt, locale)} />
                <div>
                  <div className="text-xs text-muted-foreground">{t("admin.plan")}</div>
                  <div className="flex items-center gap-2 mt-1">
                    <PlanBadge plan={detailLive.plan} />
                    {(() => {
                      const usage = api.admin.getTenantUsage(detailLive.id);
                      return usage.exceedsBranches || usage.exceedsUsers ? (
                        <StatusPill tone="warning" icon={<AlertTriangle />}>{t("admin.planLimitsExceeded")}</StatusPill>
                      ) : null;
                    })()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">{t("common.status")}</div>
                  <div className="mt-1"><StatusBadge status={detailLive.status} /></div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">{t("admin.billingStatus")}</div>
                  <div className="mt-1">
                    <StatusPill tone={detailLive.billingStatus === "ok" ? "success" : detailLive.billingStatus === "due" ? "warning" : detailLive.billingStatus === "overdue" ? "danger" : "neutral"}>
                      {t(`admin.billingStatus.${detailLive.billingStatus ?? "ok"}` as TranslationKey)}
                    </StatusPill>
                  </div>
                </div>
                <DetailItem label={t("admin.mrr")} value={formatMoney(detailLive.monthlyRevenue, "ILS", locale)} />
                <DetailItem label={t("admin.branchesCount")} value={String(branches.length)} />
                <DetailItem label={t("admin.usersCount")} value={String(detailLive.usersCount)} />
              </div>

              <div className="rounded-md border bg-muted/30 p-3 text-xs">
                <div className="font-medium mb-1">{t("admin.planLimits")}</div>
                <div className="text-muted-foreground">
                  {t("admin.branches")}: {PLAN_LIMITS[detailLive.plan].branches} · {t("admin.users")}: {PLAN_LIMITS[detailLive.plan].users}
                </div>
              </div>

              <div className="rounded-md border border-[hsl(var(--warning)/0.35)] bg-[hsl(var(--warning-soft))] p-3 text-xs text-[hsl(var(--warning-foreground))] flex items-start gap-2">
                <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[hsl(var(--warning))]" />
                <span>{t("admin.manualBilling")}</span>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="font-semibold">{t("admin.branches")}</div>
                  <Button size="sm" variant="outline" className="gap-2" onClick={() => setAddBranchOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    {t("admin.addBranch")}
                  </Button>
                </div>
                <div className="surface-panel overflow-hidden">
                  <table className="data-table text-xs">
                    <thead>
                      <tr>
                        <th className="text-start p-2">{t("admin.branchName")}</th>
                        <th className="text-start p-2">{t("admin.branchType")}</th>
                        <th className="text-end p-2">{t("admin.productsCount")}</th>
                        <th className="text-end p-2">{t("admin.ordersCount")}</th>
                        <th className="text-end p-2">{t("admin.usersCount")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {branches.map(({ store: b, productsCount, ordersCount, usersCount }) => (
                        <tr key={b.id}>
                          <td className="p-2">
                            <div className="font-medium">{b.name}</div>
                            {b.nameAr && <div className="text-muted-foreground" dir="rtl">{b.nameAr}</div>}
                            {b.address && <div className="text-muted-foreground">{b.address}</div>}
                          </td>
                          <td className="p-2 text-muted-foreground">
                            {b.branchType ? t(`admin.branchType.${b.branchType}` as TranslationKey) : "—"}
                          </td>
                          <td className="p-2 text-end num">{productsCount}</td>
                          <td className="p-2 text-end num">{ordersCount}</td>
                          <td className="p-2 text-end num">{usersCount}</td>
                        </tr>
                      ))}
                      {branches.length === 0 && (
                        <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{t("common.empty")}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Platform billing summary */}
              <div className="rounded-md border p-3 space-y-2">
                <div className="font-semibold text-sm">{t("admin.subscriptions.title")}</div>
                {subscription ? (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <DetailItem label={t("admin.subscriptions.status")} value={t(`admin.subscription.status.${subscription.status}` as TranslationKey)} />
                    <DetailItem label={t("admin.subscriptions.startsAt")} value={formatDate(subscription.startsAt, locale)} />
                    {subscription.trialEndsAt && <DetailItem label={t("admin.subscriptions.trialEndsAt")} value={formatDate(subscription.trialEndsAt, locale)} />}
                    <DetailItem label={t("admin.subscriptions.currentPeriod")} value={`${formatDate(subscription.currentPeriodStartsAt, locale)} → ${formatDate(subscription.currentPeriodEndsAt, locale)}`} />
                    {subscription.renewsAt && <DetailItem label={t("admin.subscriptions.renewsAt")} value={formatDate(subscription.renewsAt, locale)} />}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground">{t("common.empty")}</div>
                )}
              </div>

              <div className="rounded-md border p-3 space-y-2">
                <div className="font-semibold text-sm">{t("admin.invoices.title")}</div>
                {tenantInvoices.slice(0, 3).map((i) => (
                  <div key={i.id} className="flex items-center justify-between text-xs">
                    <span className="font-mono">{i.invoiceNumber}</span>
                    <span className="num">{formatMoney(i.amount, i.currency, locale)}</span>
                    <StatusPill tone={i.status === "paid" ? "success" : i.status === "overdue" ? "danger" : i.status === "void" ? "neutral" : "info"}>
                      {t(`admin.invoice.status.${i.status}` as TranslationKey)}
                    </StatusPill>
                  </div>
                ))}
                {tenantInvoices.length === 0 && <div className="text-xs text-muted-foreground">{t("common.empty")}</div>}
              </div>

              <div className="rounded-md border p-3 space-y-2">
                <div className="font-semibold text-sm">{t("admin.audit.title")}</div>
                {tenantAudit.map((log) => (
                  <div key={log.id} className="text-xs flex items-center justify-between gap-2">
                    <StatusPill tone="neutral">{t(`admin.audit.action.${log.action}` as TranslationKey)}</StatusPill>
                    <span className="text-muted-foreground num">{formatDateTime(log.createdAt, locale)}</span>
                  </div>
                ))}
                {tenantAudit.length === 0 && <div className="text-xs text-muted-foreground">{t("common.empty")}</div>}
              </div>

              <div className="rounded-md border border-[hsl(var(--warning)/0.35)] bg-[hsl(var(--warning-soft))] p-3 text-xs text-[hsl(var(--warning-foreground))] flex items-start gap-2">
                <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[hsl(var(--warning))]" />
                <span>{t("admin.demoOnly")}</span>
              </div>
              <AnimatedButton variant="shine" block onClick={() => toast(t("admin.openImpersonate"), { description: t("admin.demoOnly") })}>
                <ExternalLink className="h-4 w-4 inline-block me-2 align-[-3px]" />
                {t("admin.openImpersonate")}
              </AnimatedButton>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <CreateTenantSheet open={createOpen} onOpenChange={setCreateOpen} />
      <EditTenantSheet tenant={detailLive} open={editOpen} onOpenChange={setEditOpen} />
      {detailLive && <AddBranchSheet tenantId={detailLive.id} open={addBranchOpen} onOpenChange={setAddBranchOpen} />}
    </AdminShell>
  );
}

function DetailItem({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={ltr ? "text-xs" : ""} dir={ltr ? "ltr" : undefined}>{value}</div>
    </div>
  );
}
