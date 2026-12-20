import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n, formatMoney } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { PlanDefinition, TenantPlan } from "@/types";
import { AdminShell } from "./AdminShell";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Info, Pencil, Check, Layers, Sparkles, Crown, Leaf, QrCode } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { AdminPageHeader } from "./components/AdminBits";
import { runtimeConfig } from "@/config/env";
import { AmountInput } from "@/components/AmountInput";
import { parseLocalizedNumber, readMoney } from "@/utils/numbers";

const PLAN_ICON: Record<TenantPlan, JSX.Element> = {
  trial: <Leaf className="h-5 w-5" />,
  basic: <Sparkles className="h-5 w-5" />,
  pro: <Crown className="h-5 w-5" />,
};

export default function AdminPlansPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { data: plans = [] } = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.platform.listPlans() });
  const [editing, setEditing] = useState<PlanDefinition | null>(null);

  return (
    <AdminShell>
      <AdminPageHeader
        eyebrow={t("admin.nav.plans")}
        title={t("admin.plans.title")}
        subtitle={t("admin.plans.subtitle")}
        icon={<Layers className="h-6 w-6" />}
      />

      {runtimeConfig.isDemo && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-[hsl(var(--warning)/0.35)] bg-[hsl(var(--warning-soft))] p-3 text-sm text-[hsl(var(--warning-foreground))]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--warning))]" />
          <span>{t("admin.plans.mockOnly")}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {plans.map((p) => {
          const featured = p.code === "pro";
          return (
            <div
              key={p.id}
              className={cn(
                "relative rounded-2xl border bg-card shadow-sm overflow-hidden flex flex-col",
                featured ? "ring-2 ring-primary/40 shadow-lg" : "",
              )}
            >
              {featured && (
                <div
                  className="absolute top-0 end-0 rounded-bs-xl px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-primary-foreground"
                  style={{ background: "var(--gradient-primary)" }}
                >
                  ★ {t("admin.plan.pro")}
                </div>
              )}
              <div
                className="p-5 border-b"
                style={{
                  background: featured
                    ? "linear-gradient(180deg, hsl(var(--primary-soft)), transparent)"
                    : "linear-gradient(180deg, hsl(var(--muted) / 0.5), transparent)",
                }}
              >
                <div className="flex items-center gap-2 mb-3">
                  <span
                    className={cn(
                      "h-10 w-10 rounded-xl flex items-center justify-center",
                      featured ? "text-primary-foreground shadow" : "bg-primary-soft text-primary",
                    )}
                    style={featured ? { background: "var(--gradient-primary)" } : undefined}
                  >
                    {PLAN_ICON[p.code]}
                  </span>
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                      {p.code}
                    </div>
                    <div className="text-lg font-bold leading-tight">{locale === "ar" ? p.nameAr : p.name}</div>
                  </div>
                </div>
                <p className="mb-3 min-h-10 text-xs leading-5 text-muted-foreground">{locale === "ar" ? p.descriptionAr : p.description}</p>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-bold num">{formatMoney(p.monthlyPrice, p.currency, locale)}</span>
                  <span className="text-xs text-muted-foreground">/ {t("admin.plans.monthly")}</span>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {t("admin.plans.yearly")}: <span className="num font-medium">{formatMoney(p.yearlyPrice, p.currency, locale)}</span>
                </div>
              </div>

              <div className="p-5 space-y-4 flex-1">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <Limit value={p.maxBranches} label={t("admin.plans.maxBranches")} />
                  <Limit value={p.maxUsers} label={t("admin.plans.maxUsers")} />
                  <Limit value={p.maxProducts ?? 0} label={t("admin.plans.maxProducts")} />
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-2">
                    {t("admin.plans.features")}
                  </div>
                  <ul className="space-y-1.5">
                    {(locale === "ar" ? p.featuresAr : p.features).map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm">
                        <span className="h-4 w-4 rounded-full bg-primary-soft text-primary flex items-center justify-center mt-0.5 shrink-0">
                          <Check className="h-2.5 w-2.5" strokeWidth={3} />
                        </span>
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-sm", p.capabilities.onlineMenu ? "border-primary/30 bg-primary-soft text-primary" : "text-muted-foreground")}>
                  <QrCode className="h-4 w-4" />
                  <span>{t("admin.plans.onlineMenu")}</span>
                  <span className="ms-auto text-xs font-semibold">{p.capabilities.onlineMenu ? t("common.active") : t("common.inactive")}</span>
                </div>
              </div>

              <div className="p-4 border-t bg-muted/30 flex items-center justify-between">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 text-xs font-medium",
                    p.active ? "text-[hsl(var(--success))]" : "text-muted-foreground",
                  )}
                >
                  <span className={cn("h-2 w-2 rounded-full", p.active ? "bg-[hsl(var(--success))]" : "bg-muted-foreground")} />
                  {p.active ? t("common.active") : t("common.inactive")}
                </span>
                <Button size="sm" variant="outline" onClick={() => setEditing(p)} className="gap-1.5">
                  <Pencil className="h-3.5 w-3.5" /> {t("admin.plans.editPlan")}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <EditPlanSheet
        plan={editing}
        onClose={() => setEditing(null)}
        onSave={async (patch) => {
          if (!editing) return;
          await api.platform.updatePlan(editing.id, patch);
          await qc.invalidateQueries({ queryKey: ["admin", "plans"] });
          toast.success(t("admin.tenantUpdated"));
          setEditing(null);
        }}
      />
    </AdminShell>
  );
}

function Limit({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-lg bg-muted/40 px-2 py-2.5">
      <div className="text-base font-bold num leading-none">{value}</div>
      <div className="text-[10px] text-muted-foreground mt-1 leading-tight">{label}</div>
    </div>
  );
}

function EditPlanSheet({ plan, onClose, onSave }: { plan: PlanDefinition | null; onClose: () => void; onSave: (patch: Partial<PlanDefinition>) => void }) {
  const { t, locale } = useI18n();
  const [form, setForm] = useState<Partial<PlanDefinition>>({});
  const open = !!plan;
  const [monthly, setMonthly] = useState("");
  const [yearly, setYearly] = useState("");
  const monthlyPrice = readMoney(monthly);
  const yearlyPrice = readMoney(yearly);
  useEffect(() => {
    if (plan) {
      setMonthly(Number(plan.monthlyPrice).toFixed(2));
      setYearly(Number(plan.yearlyPrice).toFixed(2));
      setForm({
        name: plan.name,
        nameAr: plan.nameAr,
        description: plan.description,
        descriptionAr: plan.descriptionAr,
        features: [...plan.features],
        featuresAr: [...plan.featuresAr],
        monthlyPrice: plan.monthlyPrice,
        yearlyPrice: plan.yearlyPrice,
        maxBranches: plan.maxBranches,
        maxUsers: plan.maxUsers,
        maxProducts: plan.maxProducts,
        active: plan.active,
        capabilities: { ...plan.capabilities },
      });
    } else {
      setForm({});
    }
  }, [plan]);
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) { setForm({}); onClose(); } }}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader><SheetTitle>{t("admin.plans.editPlan")}</SheetTitle></SheetHeader>
        {plan && (
          <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); if (monthlyPrice !== null && yearlyPrice !== null) onSave({ ...form, monthlyPrice, yearlyPrice }); }}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label={t("admin.plans.nameEnglish")} value={form.name ?? ""} onChange={(name) => setForm((f) => ({ ...f, name }))} dir="ltr" />
              <TextField label={t("admin.plans.nameArabic")} value={form.nameAr ?? ""} onChange={(nameAr) => setForm((f) => ({ ...f, nameAr }))} dir="rtl" />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label={t("admin.plans.descriptionEnglish")} value={form.description ?? ""} onChange={(description) => setForm((f) => ({ ...f, description }))} dir="ltr" />
              <TextField label={t("admin.plans.descriptionArabic")} value={form.descriptionAr ?? ""} onChange={(descriptionAr) => setForm((f) => ({ ...f, descriptionAr }))} dir="rtl" />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FeatureField label={t("admin.plans.featuresEnglish")} value={form.features ?? []} onChange={(features) => setForm((f) => ({ ...f, features }))} dir="ltr" />
              <FeatureField label={t("admin.plans.featuresArabic")} value={form.featuresAr ?? []} onChange={(featuresAr) => setForm((f) => ({ ...f, featuresAr }))} dir="rtl" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm">{t("admin.plans.monthly")}<AmountInput required value={monthly} onValueChange={setMonthly} /></label>
              <label className="text-sm">{t("admin.plans.yearly")}<AmountInput required value={yearly} onValueChange={setYearly} /></label>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <NumField label={t("admin.plans.maxBranches")} value={form.maxBranches ?? 0} onChange={(v) => setForm((f) => ({ ...f, maxBranches: v }))} />
              <NumField label={t("admin.plans.maxUsers")} value={form.maxUsers ?? 0} onChange={(v) => setForm((f) => ({ ...f, maxUsers: v }))} />
              <NumField label={t("admin.plans.maxProducts")} value={form.maxProducts ?? 0} onChange={(v) => setForm((f) => ({ ...f, maxProducts: v }))} />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label className="text-xs">{t("common.active")}</Label>
              <Switch checked={form.active ?? false} onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))} />
            </div>
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div><Label className="text-xs">{locale === "ar" ? "القائمة الإلكترونية ورمز QR" : "Online menu and QR"}</Label><p className="mt-1 text-xs text-muted-foreground">{locale === "ar" ? "يتحكم في النشر والوصول العام لكل عميل مشترك في هذه الخطة." : "Controls owner publishing and public access for every tenant on this plan."}</p></div>
              <Switch checked={form.capabilities?.onlineMenu ?? false} onCheckedChange={(onlineMenu) => setForm((f) => ({ ...f, capabilities: { onlineMenu } }))} />
            </div>
            <div className="flex gap-2 pt-2">
              <AnimatedButton variant="sweep" type="submit" disabled={monthlyPrice === null || yearlyPrice === null} className="flex-1">{t("admin.save")}</AnimatedButton>
              <Button type="button" variant="outline" onClick={() => { setForm({}); onClose(); }}>{t("admin.cancel")}</Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

function TextField({ label, value, onChange, dir }: { label: string; value: string; onChange: (value: string) => void; dir: "ltr" | "rtl" }) {
  return <div className="space-y-1.5"><Label className="text-xs">{label}</Label><Input value={value} onChange={(event) => onChange(event.target.value)} dir={dir} /></div>;
}

function FeatureField({ label, value, onChange, dir }: { label: string; value: string[]; onChange: (value: string[]) => void; dir: "ltr" | "rtl" }) {
  return <div className="space-y-1.5"><Label className="text-xs">{label}</Label><textarea className="flex min-h-28 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={value.join("\n")} onChange={(event) => onChange(event.target.value.split("\n").map((item) => item.trim()).filter(Boolean))} dir={dir} /></div>;
}

function NumField({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Input type="text" inputMode="numeric" value={value} onChange={(e) => onChange(Math.max(0, parseLocalizedNumber(e.target.value) || 0))} className="num" />
    </div>
  );
}
