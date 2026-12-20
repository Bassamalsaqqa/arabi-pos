import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n, formatDate, formatMoney } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { moneyText, readMoney } from "@/utils/numbers";
import { api } from "@/services/api";
import type { PlatformInvoice, PlatformInvoiceStatus } from "@/types";
import { AdminShell } from "./AdminShell";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { FilterBar } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "sonner";
import { FileText, CheckCircle2, Ban } from "lucide-react";
import { AdminPageHeader, MicroStat, TenantAvatar } from "./components/AdminBits";

const STATUS_TONE: Record<PlatformInvoiceStatus, StatusPillTone> = {
  draft: "neutral",
  issued: "info",
  paid: "success",
  overdue: "danger",
  void: "neutral",
};

export default function AdminInvoicesPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<"all" | PlatformInvoiceStatus>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [paying, setPaying] = useState<PlatformInvoice | null>(null);

  const { data: invoices = [] } = useQuery({ queryKey: ["admin", "invoices"], queryFn: () => api.platform.listInvoices() });
  const { data: tenants = [] } = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api.admin.listTenants() });

  const filtered = useMemo(() => invoices.filter((i) => statusFilter === "all" || i.status === statusFilter), [invoices, statusFilter]);
  const tenantById = useMemo(() => Object.fromEntries(tenants.map((tn) => [tn.id, tn])), [tenants]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin", "invoices"] });
    qc.invalidateQueries({ queryKey: ["admin", "audit"] });
  };

  const voidMut = useMutation({ mutationFn: (id: string) => api.platform.voidInvoice(id), onSuccess: () => { invalidate(); toast.success(t("admin.invoices.void")); } });

  const totals = useMemo(() => {
    const due = invoices.filter((i) => i.status === "issued" || i.status === "overdue").reduce((s, i) => s + i.amount, 0);
    const paid = invoices.filter((i) => i.status === "paid").reduce((s, i) => s + i.amount, 0);
    return { due, paid, count: invoices.length };
  }, [invoices]);

  return (
    <AdminShell>
      <AdminPageHeader
        eyebrow={t("admin.nav.invoices")}
        title={t("admin.invoices.title")}
        subtitle={t("admin.invoices.subtitle")}
        icon={<FileText className="h-6 w-6" />}
        actions={
          <AnimatedButton variant="shine" onClick={() => setCreateOpen(true)}>
            {t("admin.invoices.create")}
          </AnimatedButton>
        }
        stats={
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <MicroStat tone="default" label={t("admin.invoices.title")} value={String(totals.count)} />
            <MicroStat tone="info" label={t("admin.overview.invoicesDue")} value={formatMoney(totals.due, "ILS", locale)} />
            <MicroStat tone="success" label={t("admin.invoice.status.paid")} value={formatMoney(totals.paid, "ILS", locale)} />
          </div>
        }
      />

      <FilterBar>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
          <SelectTrigger className="md:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("common.all")}</SelectItem>
            {(["draft","issued","paid","overdue","void"] as PlatformInvoiceStatus[]).map((s) => (
              <SelectItem key={s} value={s}>{t(`admin.invoice.status.${s}` as TranslationKey)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>

      <div className="surface-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th className="text-start p-3">{t("admin.invoices.number")}</th>
                <th className="text-start p-3">{t("admin.invoices.tenant")}</th>
                <th className="text-end p-3">{t("admin.invoices.amount")}</th>
                <th className="text-start p-3 hidden md:table-cell">{t("admin.invoices.dueDate")}</th>
                <th className="text-start p-3 hidden lg:table-cell">{t("admin.invoices.issuedAt")}</th>
                <th className="text-center p-3">{t("common.status")}</th>
                <th className="text-end p-3">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map((i) => {
                const tn = tenantById[i.tenantId];
                return (
                  <tr key={i.id} className="hover:bg-muted/30 transition-colors">
                    <td className="p-3 font-mono text-xs text-primary">{i.invoiceNumber}</td>
                    <td className="p-3">
                      <div className="flex items-center gap-2.5">
                        <TenantAvatar name={tn?.name} size="sm" />
                        <span className="font-medium truncate">{tn?.name ?? i.tenantId}</span>
                      </div>
                    </td>
                    <td className="p-3 text-end font-bold num">{formatMoney(i.amount, i.currency, locale)}</td>
                    <td className="p-3 hidden md:table-cell text-xs num text-muted-foreground">{formatDate(i.dueDate, locale)}</td>
                    <td className="p-3 hidden lg:table-cell text-xs num text-muted-foreground">{formatDate(i.issuedAt, locale)}</td>
                    <td className="p-3 text-center">
                      <StatusPill tone={STATUS_TONE[i.status]}>{t(`admin.invoice.status.${i.status}` as TranslationKey)}</StatusPill>
                    </td>
                    <td className="p-3 text-end">
                      <div className="inline-flex gap-1.5 justify-end">
                        {i.status !== "paid" && i.status !== "void" && (
                          <Button size="sm" variant="outline" onClick={() => setPaying(i)} className="gap-1.5">
                            <CheckCircle2 className="h-3.5 w-3.5" /> {t("admin.invoices.markPaid")}
                          </Button>
                        )}
                        {i.status !== "void" && i.status !== "paid" && (
                          <Button size="sm" variant="outline" className="text-destructive hover:text-destructive gap-1.5" onClick={() => voidMut.mutate(i.id)}>
                            <Ban className="h-3.5 w-3.5" /> {t("admin.invoices.void")}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="p-10 text-center text-muted-foreground text-sm">{t("common.empty")}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CreateInvoiceSheet key={String(createOpen)} open={createOpen} onOpenChange={setCreateOpen} onCreated={invalidate} />
      <MarkPaidSheet key={paying?.id ?? "closed"} invoice={paying} onClose={() => setPaying(null)} onPaid={invalidate} />
    </AdminShell>
  );
}

function CreateInvoiceSheet({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void }) {
  const { t, locale } = useI18n();
  const { data: plans = [] } = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.platform.listPlans(), enabled: open });
  const { data: tenants = [] } = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api.admin.listTenants() });
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ tenantId: "", amount: "", periodStart: today, periodEnd: "", dueDate: "", note: "" });

  const company = tenants.find(tn => tn.id === form.tenantId);
  const plan = plans.find(p => p.code === company?.plan && p.currency === "ILS");
  const amount = readMoney(form.amount);
  const valid = !!company && amount !== null && amount > 0 &&
    !!form.periodStart && form.periodEnd > form.periodStart && !!form.dueDate;
  const mut = useMutation({
    mutationFn: (value: number) => api.platform.createInvoice({
      tenantId: form.tenantId,
      amount: value,
      currency: "ILS",
      periodStart: new Date(form.periodStart).toISOString(),
      periodEnd: new Date(form.periodEnd).toISOString(),
      dueDate: new Date(form.dueDate).toISOString(),
      note: form.note || undefined,
    }),
    onSuccess: () => { toast.success(t("admin.invoices.create")); onCreated(); onOpenChange(false); },
    onError: (e: unknown) => toast.error(String(e)),
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader><SheetTitle>{t("admin.invoices.create")}</SheetTitle></SheetHeader>
        <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid && amount !== null && !mut.isPending) mut.mutate(amount); }}>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("admin.invoices.tenant")}</Label>
            <Select value={form.tenantId} onValueChange={(v) => setForm({ tenantId: v, amount: "", periodStart: today, periodEnd: "", dueDate: "", note: "" })}>
              <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>
                {tenants.map((tn) => <SelectItem key={tn.id} value={tn.id}>{tn.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("admin.invoices.amount")} (ILS)</Label>
            <Input dir="ltr" inputMode="decimal" required aria-label={t("admin.invoices.amount")}
              value={form.amount} aria-invalid={form.amount !== "" && (amount === null || amount <= 0)}
              onChange={(e) => setForm((f) => ({ ...f, amount: moneyText(e.target.value) }))} />
            {form.amount !== "" && (amount === null || amount <= 0) && (
              <p role="alert">{t("admin.invoices.amountHint")}</p>
            )}
            {plan && plan.monthlyPrice > 0 && (
              <Button type="button" variant="outline" className="min-h-11"
                onClick={() => setForm(f => ({ ...f, amount: Number(plan.monthlyPrice).toFixed(2) }))}>
                {t("admin.invoices.usePrice")} · {formatMoney(plan.monthlyPrice, "ILS", locale)}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t("admin.invoices.period")} ({t("admin.subscriptions.startsAt")})</Label>
              <Input type="date" required value={form.periodStart} onChange={(e) => setForm((f) => ({ ...f, periodStart: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("admin.invoices.periodEnd")}</Label>
              <Input type="date" required min={form.periodStart} value={form.periodEnd} onChange={(e) => setForm((f) => ({ ...f, periodEnd: e.target.value }))} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("admin.invoices.dueDate")}</Label>
            <Input type="date" required value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("admin.invoices.note")}</Label>
            <Input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
          </div>
          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={mut.isPending || !valid} className="flex-1">{t("admin.create")}</Button>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("admin.cancel")}</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function MarkPaidSheet({ invoice, onClose, onPaid }: { invoice: PlatformInvoice | null; onClose: () => void; onPaid: () => void }) {
  const { t } = useI18n();
  const today = new Date().toISOString().slice(0, 10);
  const [paidAt, setPaidAt] = useState(today);
  const [method, setMethod] = useState("transfer");
  const [note, setNote] = useState("");

  const mut = useMutation({
    mutationFn: () => api.platform.markInvoicePaid(invoice!.id, { paidAt: new Date(paidAt).toISOString(), paymentMethod: method, note: note || undefined }),
    onSuccess: () => { toast.success(t("admin.invoices.markPaid")); onPaid(); onClose(); },
  });

  return (
    <Sheet open={!!invoice} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader><SheetTitle>{t("admin.invoices.markPaid")}</SheetTitle></SheetHeader>
        {invoice && (
          <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); mut.mutate(); }}>
            <div className="text-sm font-mono">{invoice.invoiceNumber}</div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("admin.invoices.paidAt")}</Label>
              <Input type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("admin.invoices.paymentMethod")}</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">{t("receipt.method.cash")}</SelectItem>
                  <SelectItem value="card">{t("receipt.method.card")}</SelectItem>
                  <SelectItem value="transfer">{t("expenses.method.transfer")}</SelectItem>
                  <SelectItem value="other">{t("expenses.method.other")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("admin.invoices.note")}</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="flex gap-2 pt-2">
              <Button type="submit" className="flex-1">{t("admin.save")}</Button>
              <Button type="button" variant="outline" onClick={onClose}>{t("admin.cancel")}</Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
