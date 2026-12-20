import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useStore } from "@/app/StoreProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AmountInput } from "@/components/AmountInput";
import { PaymentMethodField } from "@/components/PaymentMethodField";
import { QueryState } from "@/components/QueryState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMoney } from "@/hooks/useMoney";
import { useLedger } from "@/hooks/useLedger";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Customer, CustomerDebt, CustomerPaymentInput } from "@/types";
import { readMoney } from "@/utils/numbers";
import { storeDay } from "@/utils/storeTime";

export type AccountAction = { customer: Customer } & (
  { type: "collection" | "opening" } | { type: "reverse"; original: CustomerDebt }
);

export function CustomerPaymentDialog({ action, onClose, onRecorded }: {
  action: AccountAction;
  onClose: () => void;
  onRecorded: (movement: CustomerDebt) => void;
}) {
  const { t } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const { refresh, explain } = useLedger();
  const { customer } = action;
  const opening = action.type === "opening";
  const reversal = action.type === "reverse" ? action.original : null;
  const settings = store?.settings?.payments;
  const methods = (["cash", "card", "transfer"] as const).filter(m => m === "transfer" || settings?.[m === "cash" ? "cashEnabled" : "cardEnabled"] !== false);
  const [method, setMethod] = useState<CustomerPaymentInput["method"]>(reversal?.method ?? methods[0]);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const today = storeDay(store?.settings?.localization.timezone);
  const [day, setDay] = useState(today);
  const amount = reversal?.amount ?? readMoney(draft);
  const balance = (Math.round(customer.totalDebt * 100) + (opening || reversal ? 1 : -1) * Math.round((amount ?? 0) * 100)) / 100;
  const cash = !opening && method === "cash";
  const session = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, enabled: cash, staleTime: 0 });
  const title = t(opening ? "ledger.opening" : reversal ? "ledger.reversal" : "debts.recordPayment");
  const needsConfirmation = !!reversal || (!opening && method === "card");
  const valid = amount != null && amount > 0 && balance >= 0 && (!needsConfirmation || confirmed) &&
    (!cash || (session.isSuccess && !session.isFetching && session.data && (!reversal || session.data.id === reversal.cashSessionId))) &&
    (!opening || (day && day <= today)) && (!(opening || reversal) || note.trim());
  const post = useMutation({
    mutationFn: async () => {
      if (!valid || !amount) throw new Error("invalid");
      if (opening) return api.customerDebts.opening(customer.id, { amount, effectiveDate: day, note: note.trim() });
      const terminal = method === "card" ? { terminalConfirmed: true, terminalReference: reference.trim() || undefined } : {};
      if (reversal) return api.customerDebts.reverse(customer.id, reversal.id, { reason: note.trim(), ...terminal });
      return api.customerDebts.recordPayment(customer.id, {
        amount, method, cashSessionId: cash ? session.data?.id : undefined, note: note.trim() || undefined, ...terminal,
      });
    },
    onSuccess: movement => { void refresh(); onRecorded(movement); },
  });

  return (
    <Dialog open onOpenChange={next => !next && !post.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{opening ? t("ledger.openingHelp") : customer.name}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
          <span>{opening ? customer.name : reversal ? reversal.referenceNumber : t("debts.balance")}</span>
          <bdi className="num text-xl font-bold">{money(reversal?.amount ?? customer.totalDebt)}</bdi>
        </div>
        {!opening && !reversal && <PaymentMethodField methods={methods} value={method}
          onChange={m => { setMethod(m); setConfirmed(false); setReference(""); }} />}
        {cash && (session.isPending || session.isError ? <QueryState query={session} /> :
          !session.data && <Link className="text-sm font-medium text-primary underline" to="/cash-sessions">{t("ledger.needDrawer")}</Link>)}
        {opening && <label className="space-y-1 text-sm font-medium">{t("ledger.date")}
          <Input type="date" value={day} max={today} required onChange={event => setDay(event.target.value)} />
        </label>}
        {!reversal && <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between">
            <Label htmlFor="account-amount">{t("common.amount")}</Label>
            {!opening && <Button variant="link" size="sm" onClick={() => setDraft(customer.totalDebt.toFixed(2))}>{t("ledger.payAll")}</Button>}
          </div>
          <AmountInput id="account-amount" autoFocus required className="h-14 text-2xl font-bold" value={draft} onValueChange={setDraft} />
        </div>}
        {!opening && method === "card" && <label className="space-y-1 text-sm font-medium">
          {t("ledger.referenceTerminal")} ({t("common.optional")})
          <Input maxLength={100} value={reference} onChange={event => setReference(event.target.value)} />
        </label>}
        <label className="space-y-1 text-sm font-medium">
          {t(opening ? "ledger.source" : reversal ? "ledger.reason" : "common.note")}
          {!opening && !reversal && " (" + t("common.optional") + ")"}
          <Textarea required={!!reversal || opening} rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} />
        </label>
        {needsConfirmation && <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
          <input className="size-5 accent-primary" type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          {t(reversal ? "ledger.returnFunds" : "ledger.received")}
          {reversal && <bdi>{t(`expenses.method.${method}`)}</bdi>}
        </label>}
        {amount != null && (balance < 0 ? <p role="alert" className="text-destructive">{t("ledger.invalidBalance")}</p> :
          <div className="flex flex-wrap justify-between gap-1 rounded-xl bg-muted p-3">
            {t(reversal || opening ? "debts.balance" : "ledger.remaining")}<bdi className="num font-bold">{money(balance)}</bdi>
          </div>)}
        {post.isError && <p role="alert" className="text-destructive">{explain(post.error)}</p>}
        <DialogFooter className="sticky bottom-0 bg-card py-2">
          <Button variant="outline" disabled={post.isPending} onClick={onClose}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={!valid || post.isPending} onClick={() => post.mutate()}>
            {post.isPending ? t("common.loading") : reversal ? t("ledger.reversal") : opening ? t("common.save") : t("common.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
