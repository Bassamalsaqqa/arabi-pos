import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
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
  const network = useNetworkStatus();
  const [pending, setPending] = useState(() => api.supplierBills.pendingPayment(bill.id));
  const saved = pending === "unavailable" ? null : pending;
  const [draft, setDraft] = useState(saved?.body.amount.toFixed(2) ?? "");
  const [note, setNote] = useState(saved?.body.note ?? "");
  const [method, setMethod] = useState<SupplierBillPayment["method"]>(saved?.body.method ?? "cash");
  const cash = method === "cash";
  const shift = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, staleTime: 0, enabled: cash && !pending });
  const amount = readMoney(draft);
  const remaining = (Math.round(bill.remainingAmount * 100) - Math.round((amount ?? 0) * 100)) / 100;
  const valid = !!amount && remaining >= 0 && (!cash || (shift.isSuccess && !!shift.data && !shift.isFetching));
  const pay = useMutation({
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      if (saved) return api.supplierBills.pay(bill.id, saved.body, saved.key);
      if (pending || !valid || !amount) throw new Error("invalid");
      return api.supplierBills.pay(bill.id, { amount, method, cashSessionId: cash ? shift.data?.id : undefined, note: note.trim() || undefined });
    },
    onError: () => {
      const attempt = api.supplierBills.pendingPayment(bill.id);
      setPending(attempt);
      if (attempt && attempt !== "unavailable") {
        setDraft(attempt.body.amount.toFixed(2));
        setMethod(attempt.body.method);
        setNote(attempt.body.note ?? "");
      }
      void refresh();
    },
    onSuccess: () => { void refresh(); onClose(); },
  });
  const error = pay.isError ? explain(pay.error) : undefined;
  return (
    <Dialog open onOpenChange={next => !next && !pay.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t(pending ? "bills.reviewPayment" : "bills.payNow")}</DialogTitle>
          <DialogDescription>{[bill.supplierName, bill.invoiceNumber].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>
        {pending === "unavailable" ? <p role="alert" className="text-destructive">{t("tender.cannotSave")}</p> :
          saved ? <p role="alert" className="rounded-lg bg-muted p-3 text-sm">{t("bills.unconfirmed")}</p> :
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            {t("bills.remaining")}<bdi className="num text-xl font-bold">{money(bill.remainingAmount)}</bdi>
          </div>}
        <fieldset className="grid min-w-0 gap-4" disabled={!!pending || pay.isPending} aria-label={t("bills.payNow")}>
          <PaymentMethodField methods={["cash", "card", "transfer"]} value={method} onChange={setMethod} />
          {!pending && cash && (shift.isPending || shift.isError ? <QueryState query={shift} /> :
            !shift.data && <Link className="text-sm text-primary underline" to="/cash-sessions">{t("bills.requireSession")}</Link>)}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <label htmlFor="bill-payment" className="text-sm font-medium">{t("common.amount")}</label>
              {!pending && <Button variant="link" onClick={() => setDraft(bill.remainingAmount.toFixed(2))}>{t("ledger.payAll")}</Button>}
            </div>
            <AmountInput id="bill-payment" autoFocus={!pending} required value={draft} onValueChange={setDraft} className="h-14 text-2xl font-bold" />
          </div>
          <label className="space-y-1 text-sm font-medium">{t("common.note")} ({t("common.optional")})
            <Input maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
          </label>
        </fieldset>
        {!pending && (remaining < 0 ? <p role="alert" className="text-destructive">{t("ledger.invalidBalance")}</p> :
          amount != null && <div className="flex flex-wrap justify-between gap-1 rounded-lg bg-muted p-3">
            {t("ledger.remaining")}<bdi className="num font-bold">{money(remaining)}</bdi>
          </div>)}
        {error && pending !== "unavailable" && (!saved || error !== t("ledger.retry")) &&
          <p role="alert" className="text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pay.isPending}>{t(pending ? "common.close" : "common.cancel")}</Button>
          <Button size="lg" disabled={pay.isPending || (pending ? !saved : !valid)} onClick={() => pay.mutate()}>
            {t(saved ? "bills.retryPayment" : "common.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
