import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AmountInput } from "@/components/AmountInput";
import { PaymentMethodField } from "@/components/PaymentMethodField";
import { QueryState } from "@/components/QueryState";
import { Input } from "@/components/ui/input";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { SupplierBill, SupplierBillPayment } from "@/types";
import { readMoney } from "@/utils/numbers";

export function BillPayment({ bill, onClose }: { bill: Pick<SupplierBill, "id" | "supplierName" | "invoiceNumber" | "remainingAmount">; onClose: () => void }) {
  const { t } = useI18n();
  const { refresh, explain } = useLedger();
  const money = useMoney();
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState<SupplierBillPayment["method"]>("cash");
  const cash = method === "cash";
  const shift = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, staleTime: 0, enabled: cash });
  const amount = readMoney(draft);
  const remaining = (Math.round(bill.remainingAmount * 100) - Math.round((amount ?? 0) * 100)) / 100;
  const valid = !!amount && remaining >= 0 && (!cash || (shift.isSuccess && !!shift.data && !shift.isFetching));
  const pay = useMutation({
    mutationFn: async () => {
      if (!valid || !amount) throw new Error("invalid");
      return api.supplierBills.pay(bill.id, { amount, method, cashSessionId: cash ? shift.data?.id : undefined, note: note.trim() || undefined });
    },
    onSuccess: () => { void refresh(); onClose(); },
  });
  return (
    <Dialog open onOpenChange={next => !next && !pay.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("bills.payNow")}</DialogTitle>
          <DialogDescription>{[bill.supplierName, bill.invoiceNumber].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          {t("bills.remaining")}<bdi className="num text-xl font-bold">{money(bill.remainingAmount)}</bdi>
        </div>
        <PaymentMethodField methods={["cash", "card", "transfer"]} value={method} onChange={setMethod} />
        {cash && (shift.isPending || shift.isError ? <QueryState query={shift} /> :
          !shift.data && <Link className="text-sm text-primary underline" to="/cash-sessions">{t("bills.requireSession")}</Link>)}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <label htmlFor="bill-payment" className="text-sm font-medium">{t("common.amount")}</label>
            <Button variant="link" onClick={() => setDraft(bill.remainingAmount.toFixed(2))}>{t("ledger.payAll")}</Button>
          </div>
          <AmountInput id="bill-payment" autoFocus required value={draft} onValueChange={setDraft} className="h-14 text-2xl font-bold" />
        </div>
        <label className="space-y-1 text-sm font-medium">{t("common.note")} ({t("common.optional")})
          <Input maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
        </label>
        {remaining < 0 ? <p role="alert" className="text-destructive">{t("ledger.invalidBalance")}</p> :
          amount != null && <div className="flex flex-wrap justify-between gap-1 rounded-lg bg-muted p-3">
            {t("ledger.remaining")}<bdi className="num font-bold">{money(remaining)}</bdi>
          </div>}
        {pay.isError && <p role="alert" className="text-destructive">{explain(pay.error)}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pay.isPending}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={!valid || pay.isPending} onClick={() => pay.mutate()}>{t("common.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
