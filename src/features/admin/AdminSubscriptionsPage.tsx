import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n, formatDate } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { api } from "@/services/api";
import type { Subscription, SubscriptionStatus } from "@/types";
import { AdminShell } from "./AdminShell";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { FilterBar } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { RefreshCw, CalendarPlus, Pause, Play, X } from "lucide-react";
import { AdminPageHeader, MicroStat, TenantAvatar } from "./components/AdminBits";

const STATUS_TONE: Record<SubscriptionStatus, StatusPillTone> = {
  trialing: "warning",
  active: "success",
  past_due: "danger",
  suspended: "neutral",
  cancelled: "neutral",
  expired: "neutral",
};

export default function AdminSubscriptionsPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<"all" | SubscriptionStatus>("all");
  const [planFilter, setPlanFilter] = useState<string>("all");
  const [extendOf, setExtendOf] = useState<Subscription | null>(null);

  const { data: subs = [] } = useQuery({ queryKey: ["admin", "subscriptions"], queryFn: () => api.platform.listSubscriptions() });
  const { data: tenants = [] } = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api.admin.listTenants() });
  const { data: plans = [] } = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.platform.listPlans() });

  const filtered = useMemo(() => {
    return subs.filter((s) => {
      if (statusFilter !== "all" && s.status !== statusFilter) return false;
      if (planFilter !== "all" && s.planId !== planFilter) return false;
      return true;
    });
  }, [subs, statusFilter, planFilter]);

  const tenantById = useMemo(() => Object.fromEntries(tenants.map((tn) => [tn.id, tn])), [tenants]);
  

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin", "subscriptions"] });
    qc.invalidateQueries({ queryKey: ["admin", "audit"] });
    qc.invalidateQueries({ queryKey: ["admin", "tenants"] });
  };

  const changePlan = useMutation({
    mutationFn: ({ tenantId, planId }: { tenantId: string; planId: string }) => api.platform.changeTenantPlan(tenantId, planId),
    onSuccess: () => { invalidate(); toast.success(t("admin.subscriptions.changePlan")); },
  });
  const pause = useMutation({ mutationFn: (id: string) => api.platform.pauseSubscription(id), onSuccess: () => { invalidate(); toast.success(t("admin.subscriptions.pause")); } });
  const resume = useMutation({ mutationFn: (id: string) => api.platform.resumeSubscription(id), onSuccess: () => { invalidate(); toast.success(t("admin.subscriptions.resume")); } });
  const cancel = useMutation({ mutationFn: (id: string) => api.platform.cancelSubscription(id), onSuccess: () => { invalidate(); toast.success(t("admin.subscriptions.cancel")); } });
  const extend = useMutation({
    mutationFn: ({ id, until }: { id: string; until: string }) => api.platform.extendSubscription(id, until),
    onSuccess: () => { invalidate(); toast.success(t("admin.subscriptions.extend")); setExtendOf(null); },
  });

  const summary = useMemo(() => ({
    trialing: subs.filter((s) => s.status === "trialing").length,
    active: subs.filter((s) => s.status === "active").length,
    pastDue: subs.filter((s) => s.status === "past_due").length,
    cancelled: subs.filter((s) => s.status === "cancelled" || s.status === "expired").length,
  }), [subs]);

  return (
    <AdminShell>
      <AdminPageHeader
        eyebrow={t("admin.nav.subscriptions")}
        title={t("admin.subscriptions.title")}
        subtitle={t("admin.subscriptions.subtitle")}
        icon={<RefreshCw className="h-6 w-6" />}
        stats={
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <MicroStat tone="warning" label={t("admin.subscription.status.trialing")} value={String(summary.trialing)} />
            <MicroStat tone="success" label={t("admin.subscription.status.active")} value={String(summary.active)} />
            <MicroStat tone="danger" label={t("admin.subscription.status.past_due")} value={String(summary.pastDue)} />
            <MicroStat tone="default" label={t("admin.subscription.status.cancelled")} value={String(summary.cancelled)} />
          </div>
        }
      />

      <FilterBar>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
          <SelectTrigger className="md:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("common.all")}</SelectItem>
            {(["trialing","active","past_due","suspended","cancelled","expired"] as SubscriptionStatus[]).map((s) => (
              <SelectItem key={s} value={s}>{t(`admin.subscription.status.${s}` as TranslationKey)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={planFilter} onValueChange={setPlanFilter}>
          <SelectTrigger className="md:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("common.all")}</SelectItem>
            {plans.map((p) => <SelectItem key={p.id} value={p.id}>{locale === "ar" ? p.nameAr : p.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </FilterBar>

      <div className="surface-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th className="text-start p-3">{t("admin.subscriptions.tenant")}</th>
                <th className="text-start p-3">{t("admin.plan")}</th>
                <th className="text-center p-3">{t("admin.subscriptions.status")}</th>
                <th className="text-start p-3 hidden md:table-cell">{t("admin.subscriptions.currentPeriod")}</th>
                <th className="text-start p-3 hidden lg:table-cell">{t("admin.subscriptions.renewsAt")}</th>
                <th className="text-end p-3">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map((s) => {
                const tn = tenantById[s.tenantId];
                return (
                  <tr key={s.id} className="hover:bg-muted/30 transition-colors">
                    <td className="p-3">
                      <div className="flex items-center gap-3">
                        <TenantAvatar name={tn?.name} size="sm" />
                        <div className="min-w-0">
                          <div className="font-medium truncate">{tn?.name ?? s.tenantId}</div>
                          <div className="text-xs text-muted-foreground" dir="ltr">{tn?.companyCode}</div>
                        </div>
                      </div>
                    </td>
                    <td className="p-3">
                      <Select value={s.planId} onValueChange={(planId) => changePlan.mutate({ tenantId: s.tenantId, planId })}>
                        <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {plans.map((pp) => <SelectItem key={pp.id} value={pp.id}>{locale === "ar" ? pp.nameAr : pp.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-3 text-center">
                      <StatusPill tone={STATUS_TONE[s.status]}>{t(`admin.subscription.status.${s.status}` as TranslationKey)}</StatusPill>
                    </td>
                    <td className="p-3 hidden md:table-cell text-xs num text-muted-foreground">
                      {formatDate(s.currentPeriodStartsAt, locale)} → {formatDate(s.currentPeriodEndsAt, locale)}
                    </td>
                    <td className="p-3 hidden lg:table-cell text-xs num text-muted-foreground">{s.renewsAt ? formatDate(s.renewsAt, locale) : "—"}</td>
                    <td className="p-3 text-end">
                      <div className="inline-flex gap-1.5 flex-wrap justify-end">
                        <Button size="sm" variant="outline" onClick={() => setExtendOf(s)} className="gap-1.5">
                          <CalendarPlus className="h-3.5 w-3.5" /> {t("admin.subscriptions.extend")}
                        </Button>
                        {s.status === "suspended" || s.status === "cancelled" ? (
                          <Button size="sm" variant="outline" onClick={() => resume.mutate(s.id)} className="gap-1.5">
                            <Play className="h-3.5 w-3.5" /> {t("admin.subscriptions.resume")}
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => pause.mutate(s.id)} className="gap-1.5">
                            <Pause className="h-3.5 w-3.5" /> {t("admin.subscriptions.pause")}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" className="text-destructive hover:text-destructive gap-1.5" onClick={() => cancel.mutate(s.id)}>
                          <X className="h-3.5 w-3.5" /> {t("admin.subscriptions.cancel")}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="p-10 text-center text-muted-foreground text-sm">{t("common.empty")}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ExtendSheet sub={extendOf} onClose={() => setExtendOf(null)} onConfirm={(until) => extendOf && extend.mutate({ id: extendOf.id, until })} />
    </AdminShell>
  );
}

function ExtendSheet({ sub, onClose, onConfirm }: { sub: Subscription | null; onClose: () => void; onConfirm: (until: string) => void }) {
  const { t } = useI18n();
  const [date, setDate] = useState<string>(() => {
    const d = new Date(Date.now() + 30 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  return (
    <Sheet open={!!sub} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader><SheetTitle>{t("admin.subscriptions.extend")}</SheetTitle></SheetHeader>
        <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); onConfirm(new Date(date).toISOString()); }}>
          <Label className="text-xs">{t("admin.subscriptions.extendUntil")}</Label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <div className="flex gap-2 pt-2">
            <AnimatedButton variant="sweep" type="submit" className="flex-1">{t("admin.save")}</AnimatedButton>
            <Button type="button" variant="outline" onClick={onClose}>{t("admin.cancel")}</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
