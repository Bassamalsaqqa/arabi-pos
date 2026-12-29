import { AmountInput } from "@/components/AmountInput";
import { useEffect, useId, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import type { Customer, CustomerInput } from "@/types";
import { toWesternDigits, readMoney } from "@/utils/numbers";

interface Props {
  open: boolean;
  customer: Customer | null;
  pending: boolean;
  canManageTerms: boolean;
  onClose: () => void;
  onSubmit: (data: CustomerInput) => void;
}

export function CustomerFormDialog({ open, customer, pending, canManageTerms, onClose, onSubmit }: Props) {
  const { t, locale } = useI18n();
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "", note: "", creditLimit: "", paymentTermsDays: "0" });

  useEffect(() => {
    if (!open) return;
    setForm({
      name: customer?.name ?? "",
      phone: customer?.phone ?? "",
      email: customer?.email ?? "",
      address: customer?.address ?? "",
      note: customer?.note ?? "",
      creditLimit: customer?.creditLimit == null ? "" : customer.creditLimit.toFixed(2),
      paymentTermsDays: String(customer?.paymentTermsDays ?? 0),
    });
  }, [customer, open]);

  const update = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const creditLimit = readMoney(form.creditLimit);
  const paymentTermsDays = Number(form.paymentTermsDays);
  const daysHint = useId();
  const invalidDays = !/^\d{1,3}$/.test(form.paymentTermsDays) || paymentTermsDays > 365;
  const invalidCredit = form.creditLimit !== "" && creditLimit === null;
  const invalidTerms = canManageTerms && (invalidCredit || invalidDays);
  const daysMessage = locale === "ar" ? "أدخل عدد الأيام من 0 إلى 365." : "Enter 0 to 365 days.";
  const submit = () => onSubmit({
    name: form.name.trim(),
    phone: form.phone.trim() || undefined,
    email: form.email.trim() || undefined,
    address: form.address.trim() || undefined,
    note: form.note.trim() || undefined,
    ...(canManageTerms && creditLimit !== (customer?.creditLimit ?? null) && { creditLimit }),
    ...(canManageTerms && paymentTermsDays !== (customer?.paymentTermsDays ?? 0) && { paymentTermsDays }),
  });

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-w-2xl rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">{customer ? t("debts.editCustomer") : t("debts.addCustomer")}</DialogTitle>
          <DialogDescription className="sr-only">{t(canManageTerms ? "debts.customerFormDescription" : "debts.profile")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("common.name")}><Input className="min-h-11 rounded-xl bg-muted/50" autoFocus required maxLength={160} value={form.name} onChange={(event) => update("name", event.target.value)} /></Field>
          <Field label={t("common.phone")}><Input className="num min-h-11 rounded-xl bg-muted/50" inputMode="tel" dir="ltr" maxLength={40} value={form.phone} onChange={(event) => update("phone", toWesternDigits(event.target.value))} /></Field>
        </div>
        {!canManageTerms && !customer && <p className="rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm text-muted-foreground">
          {locale === "ar" ? "يمكن للمدير أو المالك السماح بالبيع الآجل بعد حفظ العميل." : "A manager or owner can enable credit after you save this customer."}
        </p>}
        <details open={!!customer || undefined} className="group rounded-xl bg-muted/40 px-3.5 py-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            <span>
              {t("debts.profile")}{canManageTerms && <> · {t("debts.creditLimit")}</>}
              {invalidTerms && <span className="block text-destructive group-open:hidden">
                {invalidCredit && <span className="block">{locale === "ar" ? "صحّح حد الائتمان، مثلاً 100.00." : "Correct the credit limit, e.g. 100.00."}</span>}
                {invalidDays && <span className="block">{t("debts.paymentTerms")} · {daysMessage}</span>}
              </span>}
            </span>
            <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-xs">
              <Plus className="size-4 group-open:hidden" />
              <Minus className="hidden size-4 group-open:block" />
            </span>
          </summary>
          <div className="grid gap-4 border-t py-3 sm:grid-cols-2">
          <Field label={t("debts.email")}><Input className="min-h-11 rounded-xl bg-card" type="email" value={form.email} onChange={(event) => update("email", event.target.value)} /></Field>
          <Field label={t("debts.address")}><Input className="min-h-11 rounded-xl bg-card" value={form.address} onChange={(event) => update("address", event.target.value)} /></Field>
          {canManageTerms && <>
            <Field label={t("debts.creditLimit")}><AmountInput className="min-h-11 rounded-xl bg-card" aria-label={t("debts.creditLimit")} value={form.creditLimit} placeholder={t("debts.unlimited")} onValueChange={(draft) => update("creditLimit", draft)} /></Field>
            <div className="space-y-1.5">
              <Field label={t("debts.paymentTerms")}>
                <Input
                  className="num min-h-11 rounded-xl bg-card"
                  dir="ltr" inputMode="numeric" value={form.paymentTermsDays}
                  aria-invalid={invalidDays} aria-describedby={daysHint}
                  onChange={(event) => update("paymentTermsDays", toWesternDigits(event.target.value))}
                />
              </Field>
              <p id={daysHint} className={invalidDays ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                {daysMessage}
              </p>
            </div>
          </>}
          <div className="sm:col-span-2"><Field label={t("common.note")}><Textarea className="rounded-xl bg-card" value={form.note} onChange={(event) => update("note", event.target.value)} /></Field></div>
          </div>
        </details>
        <DialogFooter className="sticky bottom-0 bg-card pt-2">
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={pending || !form.name.trim() || invalidTerms} onClick={submit}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0 space-y-1.5 text-sm font-semibold">{label}{children}</label>;
}
