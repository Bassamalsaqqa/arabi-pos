import { AmountInput } from "@/components/AmountInput";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import type { Customer, CustomerInput } from "@/types";
import { normalizeNumericInput, parseLocalizedNumber, readMoney } from "@/utils/numbers";

interface Props {
  open: boolean;
  customer: Customer | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (data: CustomerInput) => void;
}

export function CustomerFormDialog({ open, customer, pending, onClose, onSubmit }: Props) {
  const { t } = useI18n();
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "", note: "", creditLimit: "", paymentTermsDays: "0" });

  useEffect(() => {
    if (!open) return;
    setForm({
      name: customer?.name ?? "",
      phone: customer?.phone ?? "",
      email: customer?.email ?? "",
      address: customer?.address ?? "",
      note: customer?.note ?? "",
      creditLimit: customer?.creditLimit == null ? "" : String(customer.creditLimit),
      paymentTermsDays: String(customer?.paymentTermsDays ?? 0),
    });
  }, [customer, open]);

  const update = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = () => onSubmit({
    name: form.name.trim(),
    phone: form.phone.trim() || undefined,
    email: form.email.trim() || undefined,
    address: form.address.trim() || undefined,
    note: form.note.trim() || undefined,
    creditLimit: form.creditLimit === "" ? undefined : readMoney(form.creditLimit) ?? undefined,
    paymentTermsDays: Math.max(0, Math.round(parseLocalizedNumber(form.paymentTermsDays) || 0)),
  });

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{customer ? t("debts.editCustomer") : t("debts.addCustomer")}</DialogTitle>
          <DialogDescription className="sr-only">{t("debts.customerFormDescription")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("common.name")}><Input autoFocus value={form.name} onChange={(event) => update("name", event.target.value)} /></Field>
          <Field label={t("common.phone")}><Input inputMode="tel" value={form.phone} onChange={(event) => update("phone", normalizeNumericInput(event.target.value))} /></Field>
          <Field label={t("debts.email")}><Input type="email" value={form.email} onChange={(event) => update("email", event.target.value)} /></Field>
          <Field label={t("debts.address")}><Input value={form.address} onChange={(event) => update("address", event.target.value)} /></Field>
          <Field label={t("debts.creditLimit")}><AmountInput aria-label={t("debts.creditLimit")} value={form.creditLimit} placeholder={t("debts.unlimited")} onValueChange={(draft) => update("creditLimit", draft)} /></Field>
          <Field label={t("debts.paymentTerms")}><Input inputMode="numeric" value={form.paymentTermsDays} onChange={(event) => update("paymentTermsDays", normalizeNumericInput(event.target.value))} /></Field>
          <div className="sm:col-span-2"><Field label={t("common.note")}><Textarea value={form.note} onChange={(event) => update("note", event.target.value)} /></Field></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={pending || !form.name.trim() || (form.creditLimit !== "" && readMoney(form.creditLimit) === null) || !/^\d{1,3}$/.test(form.paymentTermsDays)} onClick={submit}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><Label className="mb-1.5 block">{label}</Label>{children}</div>;
}
