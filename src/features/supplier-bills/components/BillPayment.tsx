import { useRef, useState } from "react";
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
import { minor } from "@/utils/purchases";
import { useBillBalance } from "../useBillBalance";

export function BillPayment({ bill, onClose }: { bill: Pick<SupplierBill, "id" | "supplierId" | "supplierName" | "invoiceNumber">; onClose: () => void }) {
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
  const { current, balance } = useBillBalance(bill, !pending);
  const payable = !!current && !current.needsReview && current.remainingAmount > 0;
  const amount = readMoney(draft);
  const remaining = current && amount != null ? (minor(current.remainingAmount) - minor(amount)) / 100 : null;
  const exceeds = remaining != null && remaining < 0;
  const valid = payable && !!amount && !exceeds && (!cash || (shift.isSuccess && !!shift.data && !shift.isFetching));
  const submitting = useRef(false);
  const pay = useMutation({
    retry: false,
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      if (saved) return api.supplierBills.pay(bill.id, saved.body, saved.key);
      if (pending || !valid || !amount || !current) throw new Error("invalid");
      return api.supplierBills.pay(bill.id, {
        amount, method, cashSessionId: cash ? shift.data?.id : undefined, note: note.trim() || undefined,
        expectedRemainingAmount: current.remainingAmount,
      });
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
    onSettled: () => { submitting.current = false; },
  });
  const canSubmit = !pay.isPending && (pending ? !!saved : valid);
  const submit = () => {
    if (submitting.current || !canSubmit) return;
    submitting.current = true;
    pay.mutate();
  };
  const editAmount = (value: string) => {
    if (pay.isError) pay.reset();
    setDraft(value);
  };
  const error = pay.isError ? explain(pay.error) : undefined;
  return (
    <Dialog open onOpenChange={next => !next && !pay.isPending && onClose()}>
      <DialogContent className="max-w-lg gap-3.5 rounded-2xl [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">{t(pending ? "bills.reviewPayment" : "bills.payNow")}</DialogTitle>
          <DialogDescription><bdi>{bill.supplierName}</bdi>{bill.invoiceNumber && <> · <bdi>{bill.invoiceNumber}</bdi></>}</DialogDescription>
        </DialogHeader>
        {pending === "unavailable" ? <p role="alert" className="surface-danger p-3.5 text-sm font-medium">{t("tender.cannotSave")}</p> :
          saved ? <p role="alert" className="surface-warning p-3.5 text-sm font-medium text-warning">{t("bills.unconfirmed")}</p> :
          !current ? <QueryState query={balance} /> : <>
            <div role="status" className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-muted/70 px-4 py-3">
              {t("bills.remaining")}<bdi className="num text-2xl font-bold">{money(current.remainingAmount)}</bdi>
            </div>
            {!payable && <p role="alert" className="surface-warning p-3 text-sm font-medium text-warning">{t(current.needsReview ? "purchase.review" : current.creditedAmount ? "supplier.settled" : "bills.statusPaid")}</p>}
          </>}
        <fieldset className="grid min-w-0 grid-cols-1 gap-3.5" disabled={!!pending || pay.isPending} aria-label={t("bills.payNow")}>
          <PaymentMethodField methods={["cash", "card", "transfer"]} value={method} onChange={setMethod} />
          {!pending && cash && (shift.isPending || shift.isError ? <QueryState query={shift} /> :
            !shift.data && <Link className="surface-warning flex min-h-11 items-center px-3.5 py-2 text-sm font-semibold text-warning underline" to="/cash-sessions">{t("bills.requireSession")}</Link>)}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="bill-payment" className="text-sm font-semibold">{t("common.amount")}</label>
              {!pending && <Button variant="secondary" size="sm" disabled={!payable} onClick={() => payable && editAmount(current.remainingAmount.toFixed(2))}>{t("ledger.payAll")}</Button>}
            </div>
            <AmountInput id="bill-payment" autoFocus={!pending} required value={draft} onValueChange={editAmount} className="min-h-14 rounded-xl bg-muted/50 text-2xl font-bold md:text-2xl"
              aria-invalid={exceeds} aria-describedby={exceeds ? "bill-overpayment" : undefined} />
          </div>
          <label className="space-y-1.5 text-sm font-semibold">{t("common.note")} ({t("common.optional")})
            <Input className="min-h-11 rounded-xl bg-muted/50" dir="auto" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
          </label>
        </fieldset>
        {exceeds ? <p id="bill-overpayment" role="alert" className="surface-danger px-3.5 py-2.5 text-sm font-semibold">{t("ledger.invalidBalance")}</p> :
          payable && remaining != null && <div role="status" className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[hsl(var(--success-soft))] px-4 py-3 text-[hsl(var(--success))]">
            {t("ledger.remaining")}<bdi className="num text-xl font-bold">{money(remaining)}</bdi>
          </div>}
        {error && !exceeds && pending !== "unavailable" && (!saved || error !== t("ledger.retry")) &&
          <p role="alert" className="surface-danger px-3.5 py-2.5 text-sm font-medium">{error}</p>}
        <DialogFooter className="sticky bottom-0 bg-card pt-2">
          <Button variant="outline" onClick={onClose} disabled={pay.isPending}>{t(pending ? "common.close" : "common.cancel")}</Button>
          <Button size="lg" disabled={!canSubmit} onClick={submit}>
            {t(saved ? "bills.retryPayment" : "common.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
