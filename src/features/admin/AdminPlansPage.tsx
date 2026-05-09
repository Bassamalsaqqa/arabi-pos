import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n, formatMoney } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { PlanDefinition } from "@/types";
import { AdminShell } from "./AdminShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Info, Pencil } from "lucide-react";
import { toast } from "sonner";

export default function AdminPlansPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { data: plans = [] } = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.platform.listPlans() });
  const [editing, setEditing] = useState<PlanDefinition | null>(null);

  return (
    <AdminShell>
      <div className="mb-5">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{t("admin.plans.title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">{t("admin.plans.subtitle")}</p>
      </div>

      <div className="mb-4 flex items-start gap-2 rounded-md border border-amber-300/40 bg-amber-100/40 dark:bg-amber-500/10 p-3 text-sm">
        <Info className="h-4 w-4 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
        <span>{t("admin.plans.mockOnly")}</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {plans.map((p) => (
          <div key={p.id} className="card-surface p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs text-muted-foreground uppercase tracking-wide">{p.code}</div>
                <div className="text-lg font-bold">{locale === "ar" ? p.nameAr : p.name}</div>
              </div>
              <Button size="sm" variant="outline" onClick={() => setEditing(p)} className="gap-1.5">
                <Pencil className="h-3.5 w-3.5" /> {t("admin.plans.editPlan")}
              </Button>
            </div>
            <div>
              <div className="text-2xl font-bold num">{formatMoney(p.monthlyPrice, p.currency, locale)}</div>
              <div className="text-xs text-muted-foreground">{t("admin.plans.monthly")} · {t("admin.plans.yearly")}: {formatMoney(p.yearlyPrice, p.currency, locale)}</div>
            </div>
            <div className="text-sm space-y-1">
              <div>{t("admin.plans.maxBranches")}: <span className="font-semibold num">{p.maxBranches}</span></div>
              <div>{t("admin.plans.maxUsers")}: <span className="font-semibold num">{p.maxUsers}</span></div>
              {p.maxProducts !== undefined && <div>{t("admin.plans.maxProducts")}: <span className="font-semibold num">{p.maxProducts}</span></div>}
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-1">{t("admin.plans.features")}</div>
              <ul className="text-sm list-disc ms-5 space-y-0.5">
                {p.features.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </div>
            <div className="text-xs">{p.active ? t("common.active") : t("common.inactive")}</div>
          </div>
        ))}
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

function EditPlanSheet({ plan, onClose, onSave }: { plan: PlanDefinition | null; onClose: () => void; onSave: (patch: Partial<PlanDefinition>) => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState<Partial<PlanDefinition>>({});
  const open = !!plan;
  useEffect(() => {
    if (plan) {
      setForm({
        monthlyPrice: plan.monthlyPrice,
        yearlyPrice: plan.yearlyPrice,
        maxBranches: plan.maxBranches,
        maxUsers: plan.maxUsers,
        maxProducts: plan.maxProducts,
        active: plan.active,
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
          <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); onSave(form); setForm({}); }}>
            <NumField label={t("admin.plans.monthly")} value={form.monthlyPrice ?? 0} onChange={(v) => setForm((f) => ({ ...f, monthlyPrice: v }))} />
            <NumField label={t("admin.plans.yearly")} value={form.yearlyPrice ?? 0} onChange={(v) => setForm((f) => ({ ...f, yearlyPrice: v }))} />
            <NumField label={t("admin.plans.maxBranches")} value={form.maxBranches ?? 0} onChange={(v) => setForm((f) => ({ ...f, maxBranches: v }))} />
            <NumField label={t("admin.plans.maxUsers")} value={form.maxUsers ?? 0} onChange={(v) => setForm((f) => ({ ...f, maxUsers: v }))} />
            <NumField label={t("admin.plans.maxProducts")} value={form.maxProducts ?? 0} onChange={(v) => setForm((f) => ({ ...f, maxProducts: v }))} />
            <div className="flex items-center justify-between">
              <Label className="text-xs">{t("common.active")}</Label>
              <Switch checked={form.active ?? false} onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))} />
            </div>
            <div className="flex gap-2 pt-2">
              <Button type="submit" className="flex-1">{t("admin.save")}</Button>
              <Button type="button" variant="outline" onClick={() => { setForm({}); onClose(); }}>{t("admin.cancel")}</Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

function NumField({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Input type="number" inputMode="numeric" value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}
