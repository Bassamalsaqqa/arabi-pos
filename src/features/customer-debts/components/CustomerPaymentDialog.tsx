import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { Customer } from "@/types";
import { normalizeNumericInput, parseLocalizedNumber } from "@/utils/numbers";

export function CustomerPaymentDialog({ customer, pending, onClose, onSubmit }: {
  customer: Customer | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (amount: number, note?: string) => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => { if (customer) { setAmount(""); setNote(""); } }, [customer]);
  const numericAmount = parseLocalizedNumber(amount) || 0;

  return (
    <Dialog open={Boolean(customer)} onOpenChange={(value) => !value && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("debts.recordPayment")}</DialogTitle>
          <DialogDescription className="sr-only">{t("debts.paymentDescription")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b pb-3 text-sm">
            <span>{customer?.name}</span>
            <strong className="text-destructive">{money(customer?.totalDebt ?? 0)}</strong>
          </div>
          <div><Label className="mb-1.5 block">{t("common.amount")}</Label><Input autoFocus inputMode="decimal" className="h-14 text-end text-xl font-bold" value={amount} onChange={(event) => setAmount(normalizeNumericInput(event.target.value))} /></div>
          <div><Label className="mb-1.5 block">{t("common.note")}</Label><Textarea value={note} onChange={(event) => setNote(event.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={pending || numericAmount <= 0 || numericAmount > (customer?.totalDebt ?? 0)} onClick={() => onSubmit(numericAmount, note.trim() || undefined)}>{t("common.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
