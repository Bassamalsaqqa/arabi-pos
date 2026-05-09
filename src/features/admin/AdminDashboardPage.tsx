import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "@/services/api";
import { useI18n, formatDate, formatMoney } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Shield, LogOut, Search, Store as StoreIcon, Users, TrendingUp, Globe, Info, ExternalLink, Plus, Pencil, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import type { Tenant, PlatformInvoice } from "@/types";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { FilterBar } from "@/components/PageHeader";
import { CreateTenantSheet, EditTenantSheet, AddBranchSheet } from "./components/TenantForms";
import { PLAN_LIMITS } from "@/services/api/admin";
import { AdminShell } from "./AdminShell";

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
  const { t, locale, setLocale } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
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

  const handleLogout = async () => {
    await api.admin.logout();
    toast.success(t("nav.logout"));
    navigate("/admin/login", { replace: true });
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Top bar */}
      <header className="bg-slate-900 text-white">
        <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between max-w-[1600px] mx-auto">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="font-bold leading-tight">{t("admin.title")}</div>
              <div className="text-xs text-white/60">{t("admin.subtitle")}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setLocale(locale === "ar" ? "en" : "ar")} className="gap-2 text-white hover:bg-white/10 hover:text-white">
              <Globe className="h-4 w-4" />
              {locale === "ar" ? "EN" : "AR"}
            </Button>
            <Button variant="ghost" size="sm" onClick={handleLogout} className="gap-2 text-white hover:bg-white/10 hover:text-white">
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">{t("nav.logout")}</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto">
        <div className="mb-4 flex items-start gap-2 rounded-md border border-amber-300/40 bg-amber-100/40 dark:bg-amber-500/10 p-3 text-sm">
          <Info className="h-4 w-4 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
          <span>{t("admin.demoBanner")}</span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StatCard label={t("admin.tenants.total")} value={String(tenants.length)} icon={<StoreIcon className="h-5 w-5" />} />
          <StatCard label={t("admin.tenants.active")} value={String(stats.active)} icon={<StoreIcon className="h-5 w-5" />} tone="success" />
          <StatCard label={t("admin.users")} value={String(stats.users)} icon={<Users className="h-5 w-5" />} />
          <StatCard label={t("admin.mrr")} value={formatMoney(stats.mrr, "USD", locale)} icon={<TrendingUp className="h-5 w-5" />} tone="success" />
        </div>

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
          <Button onClick={() => setCreateOpen(true)} className="gap-2">
            <Plus className="h-4 w-4" />
            {t("admin.createCompany")}
          </Button>
        </FilterBar>

        <div className="surface-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="text-start p-3">{t("admin.tenants")}</th>
                  <th className="text-start p-3 hidden md:table-cell">{t("admin.owner")}</th>
                  <th className="text-start p-3 hidden lg:table-cell">{t("admin.city")}</th>
                  <th className="text-center p-3">{t("admin.plan")}</th>
                  <th className="text-center p-3">{t("common.status")}</th>
                  <th className="text-end p-3 hidden md:table-cell">{t("admin.mrr")}</th>
                  <th className="text-end p-3 hidden lg:table-cell">{t("admin.joinedAt")}</th>
                  <th className="text-end p-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((tn) => (
                  <tr key={tn.id} className="hover:bg-muted/30 cursor-pointer" onClick={() => setDetail(tn)}>
                    <td className="p-3">
                      <div className="font-semibold">{tn.name}</div>
                      <div className="text-xs text-muted-foreground" dir="ltr">{tn.ownerEmail}</div>
                    </td>
                    <td className="p-3 hidden md:table-cell">{tn.ownerName}</td>
                    <td className="p-3 hidden lg:table-cell text-muted-foreground">{tn.city}</td>
                    <td className="p-3 text-center"><PlanBadge plan={tn.plan} /></td>
                    <td className="p-3 text-center"><StatusBadge status={tn.status} /></td>
                    <td className="p-3 text-end font-semibold num hidden md:table-cell">{formatMoney(tn.monthlyRevenue, "USD", locale)}</td>
                    <td className="p-3 text-end num text-muted-foreground hidden lg:table-cell">{formatDate(tn.createdAt, locale)}</td>
                    <td className="p-3 text-end" onClick={(e) => e.stopPropagation()}>
                      {tn.status === "suspended" ? (
                        <Button size="sm" variant="outline" onClick={() => toggleMut.mutate({ id: tn.id, status: "active" })}>{t("admin.activate")}</Button>
                      ) : (
                        <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => toggleMut.mutate({ id: tn.id, status: "suspended" })}>{t("admin.suspend")}</Button>
                      )}
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={8} className="p-10 text-center text-muted-foreground text-sm">{t("common.empty")}</td></tr>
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
                <DetailItem label={t("admin.mrr")} value={formatMoney(detailLive.monthlyRevenue, "USD", locale)} />
                <DetailItem label={t("admin.branchesCount")} value={String(branches.length)} />
                <DetailItem label={t("admin.usersCount")} value={String(detailLive.usersCount)} />
              </div>

              <div className="rounded-md border bg-muted/30 p-3 text-xs">
                <div className="font-medium mb-1">{t("admin.planLimits")}</div>
                <div className="text-muted-foreground">
                  {t("admin.branches")}: {PLAN_LIMITS[detailLive.plan].branches} · {t("admin.users")}: {PLAN_LIMITS[detailLive.plan].users}
                </div>
              </div>

              <div className="rounded-md border border-amber-300/40 bg-amber-100/40 dark:bg-amber-500/10 p-3 text-xs flex items-start gap-2">
                <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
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

              <div className="rounded-md border border-amber-300/40 bg-amber-100/40 dark:bg-amber-500/10 p-3 text-xs flex items-start gap-2">
                <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
                <span>{t("admin.demoOnly")}</span>
              </div>
              <Button className="w-full gap-2" onClick={() => toast(t("admin.openImpersonate"), { description: t("admin.demoOnly") })}>
                <ExternalLink className="h-4 w-4" />
                {t("admin.openImpersonate")}
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <CreateTenantSheet open={createOpen} onOpenChange={setCreateOpen} />
      <EditTenantSheet tenant={detailLive} open={editOpen} onOpenChange={setEditOpen} />
      {detailLive && <AddBranchSheet tenantId={detailLive.id} open={addBranchOpen} onOpenChange={setAddBranchOpen} />}
    </div>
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
