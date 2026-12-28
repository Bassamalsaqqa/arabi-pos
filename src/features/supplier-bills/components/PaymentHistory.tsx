import { useRef, useState } from "react";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { SupplierBill, SupplierBillPayment } from "@/types";
import { minor } from "@/utils/purchases";
import { QueryState } from "@/components/QueryState";
import { billBalanceChanged, useBillBalance } from "../useBillBalance";

function PaymentLine({ payment, label }: { payment: SupplierBillPayment; label?: string }) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  return <div className="grid min-w-0 gap-1">
    {label && <strong>{label}</strong>}
    <div className="flex flex-wrap justify-between gap-1">
      <span>{store && <><time dateTime={payment.paidAt}><bdi>{formatDateTime(payment.paidAt, locale, store.settings?.localization.timezone)}</bdi></time> · </>}
        {t(`expenses.method.${payment.method}`)}</span>
      <bdi className="num text-base font-semibold">{money(payment.amount)}</bdi>
    </div>
    {payment.note && <p className="text-muted-foreground"><bdi>{payment.note}</bdi></p>}
  </div>;
}

export function PaymentHistory({ bill, blocked }: { bill: SupplierBill; blocked: boolean }) {
  const { t } = useI18n();
  const { abilities, restricted, selectedStore, user } = useAuth();
  const [selected, select] = useState<string>();
  const role = user?.rolesByStore?.[bill.storeId] ?? user?.role;
  const allowed = selectedStore?.id === bill.storeId && !blocked && !restricted && !bill.needsReview && hasAbility(abilities, "bills.pay")
    && (role === "manager" || role === "owner");
  const originals = new Set(bill.payments.filter(p => !p.reversalOfId).map(p => p.id));
  const corrections = new Map<string, SupplierBillPayment[]>();
  for (const p of bill.payments) {
    if (p.reversalOfId) corrections.set(p.reversalOfId, [...(corrections.get(p.reversalOfId) ?? []), p]);
  }

  return <>
    <h3 className="mt-2 font-semibold">{t("bills.paymentHistory")}</h3>
    {!bill.payments.length && <p className="pt-2 text-sm text-muted-foreground">{t("bills.emptyPayments")}</p>}
    {bill.payments.map(p => {
      if (p.reversalOfId && originals.has(p.reversalOfId)) return null;
      const linked = corrections.get(p.id);
      const canCorrect = allowed && p.canReverse === true && p.billId === bill.id && p.amount > 0 && !p.reversalOfId && !linked;
      return <div key={p.id} className="grid min-w-0 gap-2 border-t py-3 text-sm"
        role={linked ? "group" : undefined} aria-label={linked ? t("bills.corrected") : undefined}>
        <PaymentLine payment={p} label={linked ? t("bills.original") : p.reversalOfId ? t("bills.correction") : undefined} />
        {linked?.map(c => <div key={c.id} className="border-s-2 border-primary ps-3">
          <PaymentLine payment={c} label={t("bills.correction")} />
        </div>)}
        {canCorrect && <Button variant="secondary" className="justify-self-start whitespace-normal" onClick={() => select(p.id)}>{t("bills.correct")}</Button>}
        {selected === p.id && !linked && <CorrectionDialog bill={bill} payment={p} enabled={canCorrect} onClose={() => select(undefined)} />}
      </div>;
    })}
  </>;
}

function CorrectionDialog({ bill, payment, enabled, onClose }: {
  bill: SupplierBill; payment: SupplierBillPayment; enabled: boolean; onClose: () => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const { refresh, explain } = useLedger();
  const [reason, setReason] = useState("");
  const [confirmedBalance, setConfirmedBalance] = useState<number>();
  const submitting = useRef(false);
  const { balance, current } = useBillBalance(bill, enabled, payment.id);
  const ineligible = !enabled || (!!current && (current.needsReview || current.canReverse !== true));
  const after = current && !ineligible ? (minor(current.remainingAmount) + minor(payment.amount)) / 100 : undefined;
  const confirmed = after !== undefined && current?.remainingAmount === confirmedBalance;
  const valid = enabled && confirmed && !!reason.trim() && reason.trim().length <= 500;
  // Reconcile against the linked entry even after a lost reply. Until it appears,
  // only the original request may be retried, regardless of a refreshed balance.
  const correction = useDocumentSave(async () => {
    if (!valid || confirmedBalance === undefined || api.supplierBills.pendingPayment(bill.id)) throw new Error("bill/ineligible");
    return api.supplierBills.reversePayment(bill.id, payment.id, {
      reason: reason.trim(), confirmedUnpaid: true, expectedRemainingAmount: confirmedBalance,
    });
  }, refresh);
  const busy = correction.isPending;
  const canSubmit = enabled && (correction.retryOnly || valid) && !busy && !correction.isSuccess;
  return <Dialog open onOpenChange={open => { if (!open && !submitting.current) onClose(); }}>
    <DialogContent className="max-w-md [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>{t("bills.correct")}</DialogTitle>
        <DialogDescription><bdi>{bill.supplierName}</bdi>{bill.invoiceNumber && <> · <bdi>{bill.invoiceNumber}</bdi></>}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2 rounded-lg bg-muted p-3 text-sm">
        <PaymentLine payment={payment} />
        {!correction.retryOnly && (ineligible ? <p role="alert">{t("bills.ineligible")}</p>
          : after === undefined ? <QueryState query={balance} /> : <div className="flex flex-wrap justify-between gap-1 border-t pt-2">
            {t("bills.afterCorrection")}<bdi className="num font-bold">{money(after)}</bdi>
          </div>)}
      </div>
      <label className="grid gap-1 text-sm font-medium">{t("bills.correctionReason")}
        <Textarea dir="auto" required maxLength={500} disabled={correction.locked || ineligible} value={reason} onChange={e => setReason(e.target.value)} />
      </label>
      <label className="flex min-h-11 cursor-pointer items-start gap-3">
        <Checkbox className="mt-0.5 size-5" checked={correction.retryOnly || confirmed} disabled={correction.locked || after === undefined}
          onCheckedChange={v => {
            if (v && correction.isError) correction.reset();
            setConfirmedBalance(v === true ? current?.remainingAmount : undefined);
          }} />
        {t(payment.method === "cash" ? "bills.cashUnpaid" : "bills.unpaidConfirmed")}
      </label>
      {correction.isError && (billBalanceChanged(correction.error)
        ? after !== undefined && <p role="alert" className="text-destructive">{t("bills.reviewCorrection")}</p>
        : <p role="alert" className="text-destructive">{explain(correction.error)}</p>)}
      {correction.isSuccess && <p role="alert" className="text-destructive">{t("bills.checkCorrection")}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
        <Button disabled={!canSubmit} onClick={() => {
          if (!canSubmit || submitting.current) return;
          submitting.current = true;
          correction.mutate(undefined, {
            onError: () => { setConfirmedBalance(undefined); void refresh(); },
            onSettled: () => { submitting.current = false; },
          });
        }}>{t(busy ? "common.loading" : correction.retryOnly ? "common.retry" : "bills.saveCorrection")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
