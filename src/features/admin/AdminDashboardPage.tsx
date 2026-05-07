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
import { Shield, LogOut, Search, Store as StoreIcon, Users, TrendingUp, Globe, Info, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import type { Tenant } from "@/types";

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
  const map: Record<Tenant["plan"], string> = {
    trial: "bg-muted text-muted-foreground",
    basic: "bg-info/15 text-info",
    pro: "bg-primary-soft text-primary",
  };
  return <span className={`text-xs font-semibold px-2 py-1 rounded-full ${map[plan]}`}>{t(`admin.plan.${plan}` as TranslationKey)}</span>;
}

function StatusBadge({ status }: { status: Tenant["status"] }) {
  const { t } = useI18n();
  const map: Record<Tenant["status"], { cls: string; label: string }> = {
    active: { cls: "bg-success/15 text-success", label: t("admin.tenants.active") },
    trial: { cls: "bg-accent-soft text-accent", label: t("admin.tenants.trial") },
    suspended: { cls: "bg-destructive/15 text-destructive", label: t("admin.tenants.suspended") },
  };
  const m = map[status];
  return <span className={`text-xs font-semibold px-2 py-1 rounded-full ${m.cls}`}>{m.label}</span>;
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
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StatCard label={t("admin.tenants.total")} value={String(tenants.length)} icon={<StoreIcon className="h-5 w-5" />} />
          <StatCard label={t("admin.tenants.active")} value={String(stats.active)} icon={<StoreIcon className="h-5 w-5" />} tone="success" />
          <StatCard label={t("admin.users")} value={String(stats.users)} icon={<Users className="h-5 w-5" />} />
          <StatCard label={t("admin.mrr")} value={formatMoney(stats.mrr, "USD", locale)} icon={<TrendingUp className="h-5 w-5" />} tone="success" />
        </div>

        <div className="card-surface p-3 mb-4">
          <div className="relative">
            <Search className="absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("common.search")} className="ps-9" />
          </div>
        </div>

        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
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
                  <tr key={tn.id} className="hover:bg-muted/30">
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
                    <td className="p-3 text-end">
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
    </div>
  );
}
