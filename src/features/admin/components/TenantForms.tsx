import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import type {
  CreateBranchPayload,
  CreateTenantPayload,
  UpdateTenantPatch,
} from "@/services/api/admin";
import { DuplicateCompanyCodeError, ValidationError, STARTER_PRESETS } from "@/services/api/admin";
import type { StarterPreset } from "@/services/api/admin";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "sonner";
import type { StoreBranchType, Tenant, TenantBillingStatus, TenantPlan, TenantStatus } from "@/types";

const BRANCH_TYPES: StoreBranchType[] = ["main", "market", "cafe", "warehouse", "other"];
const PLANS: TenantPlan[] = ["trial", "basic", "pro"];
const STATUSES: TenantStatus[] = ["active", "trial", "suspended"];
const BILLING: TenantBillingStatus[] = ["ok", "due", "overdue", "paused"];

interface CreateProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}

const empty: CreateTenantPayload = {
  name: "", companyCode: "", ownerName: "", ownerUsername: "",
  ownerEmail: "", ownerPassword: "", plan: "trial", status: "trial", billingStatus: "ok",
  branchName: "", branchType: "main", businessType: "", city: "", address: "",
  preset: "blank",
};

export function CreateTenantSheet({ open, onOpenChange }: CreateProps) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [form, setForm] = useState<CreateTenantPayload>(empty);

  useEffect(() => { if (open) setForm(empty); }, [open]);

  const set = <K extends keyof CreateTenantPayload>(k: K, v: CreateTenantPayload[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const mut = useMutation({
    mutationFn: (p: CreateTenantPayload) => api.admin.createTenant(p),
    onSuccess: (res) => {
      toast.success(t("admin.tenantCreated"), { description: t("admin.loginAvailable") });
      qc.invalidateQueries({ queryKey: ["admin", "tenants"] });
      qc.invalidateQueries({ queryKey: ["admin", "tenant-branch-stats", res.tenant.id] });
      onOpenChange(false);
    },
    onError: (e: unknown) => {
      if (e instanceof DuplicateCompanyCodeError) toast.error(t("admin.companyCodeExists"));
      else if (e instanceof ValidationError) toast.error(`${t("admin.required")}: ${e.field}`);
      else toast.error(String(e));
    },
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader><SheetTitle>{t("admin.createCompany")}</SheetTitle></SheetHeader>
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => { e.preventDefault(); mut.mutate(form); }}
        >
          <Section title={t("admin.companyName")}>
            <FieldRow>
              <Field label={t("admin.companyName")} required>
                <Input value={form.name} onChange={(e) => set("name", e.target.value)} required />
              </Field>
              <Field label={t("admin.companyNameAr")}>
                <Input value={form.nameAr ?? ""} onChange={(e) => set("nameAr", e.target.value)} dir="rtl" />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label={t("admin.companyCode")} required>
                <Input value={form.companyCode} onChange={(e) => set("companyCode", e.target.value)} dir="ltr" placeholder="abu-khalaf" required />
              </Field>
              <Field label={t("admin.city")}>
                <Input value={form.city ?? ""} onChange={(e) => set("city", e.target.value)} />
              </Field>
            </FieldRow>
          </Section>

          <Section title={t("admin.owner")}>
            <FieldRow>
              <Field label={t("admin.ownerName")} required>
                <Input value={form.ownerName} onChange={(e) => set("ownerName", e.target.value)} required />
              </Field>
              <Field label={t("admin.ownerUsername")} required>
                <Input value={form.ownerUsername} onChange={(e) => set("ownerUsername", e.target.value)} dir="ltr" placeholder="owner" required />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label={t("admin.ownerEmail")} required>
                <Input type="email" value={form.ownerEmail ?? ""} onChange={(e) => set("ownerEmail", e.target.value)} dir="ltr" required />
              </Field>
              <Field label={t("login.password")} required>
                <Input type="password" minLength={12} value={form.ownerPassword ?? ""} onChange={(e) => set("ownerPassword", e.target.value)} dir="ltr" required />
              </Field>
            </FieldRow>
          </Section>

          <Section title={`${t("admin.plan")} / ${t("common.status")}`}>
            <FieldRow>
              <Field label={t("admin.plan")}>
                <PlanSelect value={form.plan ?? "trial"} onChange={(v) => set("plan", v)} />
              </Field>
              <Field label={t("common.status")}>
                <StatusSelect value={form.status ?? "trial"} onChange={(v) => set("status", v)} />
              </Field>
              <Field label={t("admin.billingStatus")}>
                <BillingSelect value={form.billingStatus ?? "ok"} onChange={(v) => set("billingStatus", v)} />
              </Field>
            </FieldRow>
          </Section>

          <Section title={t("admin.initialBranch")}>
            <FieldRow>
              <Field label={t("admin.branchName")} required>
                <Input value={form.branchName} onChange={(e) => set("branchName", e.target.value)} required />
              </Field>
              <Field label={t("admin.branchNameAr")}>
                <Input value={form.branchNameAr ?? ""} onChange={(e) => set("branchNameAr", e.target.value)} dir="rtl" />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label={t("admin.branchType")}>
                <BranchTypeSelect value={form.branchType ?? "main"} onChange={(v) => set("branchType", v)} />
              </Field>
              <Field label={t("admin.businessType")}>
                <Input value={form.businessType ?? ""} onChange={(e) => set("businessType", e.target.value)} />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label={t("admin.address")}>
                <Input value={form.address ?? ""} onChange={(e) => set("address", e.target.value)} />
              </Field>
              <Field label={t("admin.phone")}>
                <Input value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} dir="ltr" />
              </Field>
            </FieldRow>
            <Field label={t("admin.preset")}>
              <PresetSelect value={form.preset ?? "blank"} onChange={(v) => set("preset", v)} />
              <div className="text-xs text-muted-foreground mt-1">{t("admin.preset.hint")}</div>
            </Field>
          </Section>

          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={mut.isPending} className="flex-1">{t("admin.create")}</Button>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("admin.cancel")}</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

interface EditProps {
  tenant: Tenant | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}

export function EditTenantSheet({ tenant, open, onOpenChange }: EditProps) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [form, setForm] = useState<UpdateTenantPatch>({});

  useEffect(() => {
    if (tenant) setForm({
      name: tenant.name, nameAr: tenant.nameAr, plan: tenant.plan, status: tenant.status,
      billingStatus: tenant.billingStatus, city: tenant.city,
      ownerName: tenant.ownerName, ownerEmail: tenant.ownerEmail,
    });
  }, [tenant]);

  const set = <K extends keyof UpdateTenantPatch>(k: K, v: UpdateTenantPatch[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const mut = useMutation({
    mutationFn: (p: UpdateTenantPatch) => api.admin.updateTenant(tenant!.id, p),
    onSuccess: () => {
      toast.success(t("admin.tenantUpdated"));
      qc.invalidateQueries({ queryKey: ["admin", "tenants"] });
      onOpenChange(false);
    },
    onError: (e: unknown) => toast.error(String(e)),
  });

  if (!tenant) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader><SheetTitle>{t("admin.editCompany")}</SheetTitle></SheetHeader>
        <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); mut.mutate(form); }}>
          <FieldRow>
            <Field label={t("admin.companyName")} required>
              <Input value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} required />
            </Field>
            <Field label={t("admin.companyNameAr")}>
              <Input value={form.nameAr ?? ""} onChange={(e) => set("nameAr", e.target.value)} dir="rtl" />
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label={t("admin.ownerName")}>
              <Input value={form.ownerName ?? ""} onChange={(e) => set("ownerName", e.target.value)} />
            </Field>
            <Field label={t("admin.city")}>
              <Input value={form.city ?? ""} onChange={(e) => set("city", e.target.value)} />
            </Field>
          </FieldRow>
          <Field label={t("admin.ownerEmail")}>
            <Input type="email" value={form.ownerEmail ?? ""} onChange={(e) => set("ownerEmail", e.target.value)} dir="ltr" />
          </Field>
          <FieldRow>
            <Field label={t("admin.plan")}>
              <PlanSelect value={form.plan ?? tenant.plan} onChange={(v) => set("plan", v)} />
            </Field>
            <Field label={t("common.status")}>
              <StatusSelect value={form.status ?? tenant.status} onChange={(v) => set("status", v)} />
            </Field>
            <Field label={t("admin.billingStatus")}>
              <BillingSelect value={form.billingStatus ?? tenant.billingStatus ?? "ok"} onChange={(v) => set("billingStatus", v)} />
            </Field>
          </FieldRow>
          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={mut.isPending} className="flex-1">{t("admin.save")}</Button>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("admin.cancel")}</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

interface AddBranchProps {
  tenantId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}

const emptyBranch: CreateBranchPayload = {
  name: "", nameAr: "", branchType: "other", businessType: "", address: "", phone: "",
};

export function AddBranchSheet({ tenantId, open, onOpenChange }: AddBranchProps) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [form, setForm] = useState<CreateBranchPayload>(emptyBranch);

  useEffect(() => { if (open) setForm(emptyBranch); }, [open]);

  const set = <K extends keyof CreateBranchPayload>(k: K, v: CreateBranchPayload[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const mut = useMutation({
    mutationFn: (p: CreateBranchPayload) => api.admin.createTenantStore(tenantId, p),
    onSuccess: () => {
      toast.success(t("admin.branchCreated"));
      qc.invalidateQueries({ queryKey: ["admin", "tenant-branch-stats", tenantId] });
      qc.invalidateQueries({ queryKey: ["admin", "tenants"] });
      onOpenChange(false);
    },
    onError: (e: unknown) => {
      if (e instanceof ValidationError) toast.error(`${t("admin.required")}: ${e.field}`);
      else toast.error(String(e));
    },
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader><SheetTitle>{t("admin.addBranch")}</SheetTitle></SheetHeader>
        <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); mut.mutate(form); }}>
          <FieldRow>
            <Field label={t("admin.branchName")} required>
              <Input value={form.name} onChange={(e) => set("name", e.target.value)} required />
            </Field>
            <Field label={t("admin.branchNameAr")}>
              <Input value={form.nameAr ?? ""} onChange={(e) => set("nameAr", e.target.value)} dir="rtl" />
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label={t("admin.branchType")}>
              <BranchTypeSelect value={form.branchType ?? "other"} onChange={(v) => set("branchType", v)} />
            </Field>
            <Field label={t("admin.businessType")}>
              <Input value={form.businessType ?? ""} onChange={(e) => set("businessType", e.target.value)} />
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label={t("admin.address")}>
              <Input value={form.address ?? ""} onChange={(e) => set("address", e.target.value)} />
            </Field>
            <Field label={t("admin.phone")}>
              <Input value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} dir="ltr" />
            </Field>
          </FieldRow>
          <Field label={t("admin.preset")}>
            <PresetSelect value={form.preset ?? "blank"} onChange={(v) => set("preset", v)} />
            <div className="text-xs text-muted-foreground mt-1">{t("admin.preset.hint")}</div>
          </Field>
          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={mut.isPending} className="flex-1">{t("admin.create")}</Button>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("admin.cancel")}</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

// ---- Small helpers ---------------------------------------------------------

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      {children}
    </div>
  );
}

function FieldRow({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{children}</div>;
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}{required && <span className="text-destructive ms-1">*</span>}</Label>
      {children}
    </div>
  );
}

function PlanSelect({ value, onChange }: { value: TenantPlan; onChange: (v: TenantPlan) => void }) {
  const { t } = useI18n();
  return (
    <Select value={value} onValueChange={(v) => onChange(v as TenantPlan)}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>
        {PLANS.map((p) => <SelectItem key={p} value={p}>{t(`admin.plan.${p}` as const)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function StatusSelect({ value, onChange }: { value: TenantStatus; onChange: (v: TenantStatus) => void }) {
  const { t } = useI18n();
  const labels: Record<TenantStatus, string> = {
    active: t("admin.tenants.active"),
    trial: t("admin.tenants.trial"),
    suspended: t("admin.tenants.suspended"),
  };
  return (
    <Select value={value} onValueChange={(v) => onChange(v as TenantStatus)}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>
        {STATUSES.map((s) => <SelectItem key={s} value={s}>{labels[s]}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function BillingSelect({ value, onChange }: { value: TenantBillingStatus; onChange: (v: TenantBillingStatus) => void }) {
  const { t } = useI18n();
  return (
    <Select value={value} onValueChange={(v) => onChange(v as TenantBillingStatus)}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>
        {BILLING.map((b) => <SelectItem key={b} value={b}>{t(`admin.billingStatus.${b}` as const)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function BranchTypeSelect({ value, onChange }: { value: StoreBranchType; onChange: (v: StoreBranchType) => void }) {
  const { t } = useI18n();
  return (
    <Select value={value} onValueChange={(v) => onChange(v as StoreBranchType)}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>
        {BRANCH_TYPES.map((b) => <SelectItem key={b} value={b}>{t(`admin.branchType.${b}` as const)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function PresetSelect({ value, onChange }: { value: StarterPreset; onChange: (v: StarterPreset) => void }) {
  const { t } = useI18n();
  return (
    <Select value={value} onValueChange={(v) => onChange(v as StarterPreset)}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>
        {STARTER_PRESETS.map((p) => <SelectItem key={p} value={p}>{t(`admin.preset.${p}` as const)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// Re-export the selects so the dashboard can use them in the detail drawer if needed.
export { BranchTypeSelect, BillingSelect, PlanSelect, StatusSelect, PresetSelect };
