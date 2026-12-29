import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useTenderWriter } from "@/hooks/useTenderRecord";
import type { TenderDraft } from "@/services/savedTender";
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
import { CollectionCorrectionDialog } from "./CollectionCorrectionDialog";
import { CollectionReturnDialog } from "./CollectionReturnDialog";
import { useBusinessDay } from "@/hooks/useBusinessDay";

export type AccountAction = { customer: Customer } & (
  { type: "collection" | "opening" } | { type: "reverse" | "correct"; original: CustomerDebt }
);

export interface PaymentEvents {
  onClose: () => void;
  onRecorded: (movement: CustomerDebt) => void;
}

export function CustomerPaymentDialog({ action, ...events }: PaymentEvents & { action: AccountAction }) {
  if (action.type === "correct") return <CollectionCorrectionDialog customer={action.customer} original={action.original} {...events} />;
  return action.type === "reverse"
    ? <CollectionReturnDialog customer={action.customer} original={action.original} {...events} />
    : <PaymentEntry customer={action.customer} opening={action.type === "opening"} {...events} />;
}

function PaymentEntry({ customer, opening, onClose, onRecorded }: PaymentEvents & { customer: Customer; opening: boolean }) {
  const { t } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const { refresh, explain } = useLedger();
  const { register } = useAuth();
  const tender = useTenderWriter(opening ? undefined : customer.id);
  const devices = useQuery({ queryKey: ["registers"], queryFn: api.staffAccess.listRegisters, enabled: !opening, staleTime: 0 });
  const wrongRegister = !!devices.data?.length && !devices.data.some(device => device.active && device.id === register?.id);
  const settings = store?.settings?.payments;
  const methods = (["cash", "card", "transfer"] as const).filter(m => m === "transfer" || settings?.[m === "cash" ? "cashEnabled" : "cardEnabled"] !== false);
  const [method, setMethod] = useState<CustomerPaymentInput["method"]>(methods[0]);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [locked, lock] = useState(false);
  const { day: today } = useBusinessDay();
  const [selectedDay, setDay] = useState<string>();
  const day = selectedDay ?? today;
  const amount = readMoney(draft);
  const balance = (Math.round(customer.totalDebt * 100) + (opening ? 1 : -1) * Math.round((amount ?? 0) * 100)) / 100;
  const cash = !opening && method === "cash";
  const session = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, enabled: cash, staleTime: 0 });
  const title = t(opening ? "ledger.opening" : "debts.recordPayment");
  const needsConfirmation = !opening && method === "card";
  const ready = !!(amount != null && amount > 0 && balance >= 0 &&
    (opening || (tender.ready && devices.isSuccess && !wrongRegister)) &&
    (!cash || (session.isSuccess && !session.isFetching && session.data)) &&
    (!opening || (day && day <= today)) && (!opening || note.trim()));
  const valid = ready && (!needsConfirmation || confirmed);
  const terminal = method === "card" ? { terminalConfirmed: true, terminalReference: reference.trim() || undefined } : {};
  const expectedRegisterId = register?.id ?? null;
  const collect = { amount: amount ?? 0, method, cashSessionId: cash ? session.data?.id : undefined,
    note: note.trim() || undefined, expectedRegisterId, ...terminal };
  const record: TenderDraft = {
    kind: "collection", subjectId: customer.id, cashSessionId: collect.cashSessionId ?? null,
    path: "customers/" + customer.id + "/payments", body: collect,
    parts: [{ method, amount: collect.amount, ...terminal }],
  };
  const post = useMutation({
    networkMode: "always", gcTime: 0,
    mutationFn: async () => {
      if (!valid || !amount) throw new Error("invalid");
      if (opening) return api.customerDebts.opening(customer.id, { amount, effectiveDate: day, note: note.trim() });
      const key = tender.submit(record);
      if (key) lock(true);
      return api.customerDebts.recordPayment(customer.id, collect, key);
    },
    onSuccess: movement => { if (!opening) tender.finish(); void refresh(); onRecorded(movement); },
  });

  return (
    <Dialog open onOpenChange={next => !next && !post.isPending && onClose()}>
      <DialogContent className="max-h-[94dvh] max-w-md overflow-y-auto rounded-2xl [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">{title}</DialogTitle>
          <DialogDescription>{opening ? t("ledger.openingHelp") : customer.name}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-muted/70 px-4 py-3">
          <span className="text-sm font-medium text-muted-foreground">{opening ? customer.name : t("debts.balance")}</span>
          <bdi className="num text-2xl font-bold">{money(customer.totalDebt)}</bdi>
        </div>
        {!opening && devices.isError && <QueryState query={devices} />}
        {wrongRegister && <Link to="/cash-sessions" className="surface-warning flex min-h-11 items-center px-3.5 py-2 text-sm font-semibold text-warning underline">{t("pos.checkRegister")}</Link>}
        {tender.ready === false && <Link to="/cash-sessions" className="surface-warning flex min-h-11 items-center px-3.5 py-2 text-sm font-semibold text-warning underline">{t("tender.reconcile")}</Link>}
        <fieldset className="grid min-w-0 gap-4" disabled={locked || post.isPending || !tender.ready || wrongRegister}>
        {!opening && <PaymentMethodField methods={methods} value={method}
          onChange={m => { setMethod(m); setConfirmed(false); setReference(""); }} />}
        {cash && (session.isPending || session.isError ? <QueryState query={session} /> :
          !session.data && <Link className="surface-warning flex min-h-11 items-center px-3.5 py-2 text-sm font-semibold text-warning underline" to="/cash-sessions">{t("ledger.needDrawer")}</Link>)}
        {opening && <label className="space-y-1.5 text-sm font-semibold">{t("ledger.date")}
          <Input className="min-h-11 rounded-xl bg-muted/50" type="date" value={day} max={today} disabled={!today} required onChange={event => setDay(event.target.value)} />
        </label>}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="account-amount" className="text-sm font-semibold">{t("common.amount")}</Label>
            {!opening && <Button variant="secondary" size="sm" onClick={() => setDraft(customer.totalDebt.toFixed(2))}>{t("ledger.payAll")}</Button>}
          </div>
          <AmountInput id="account-amount" autoFocus required className="min-h-14 rounded-xl bg-muted/50 text-2xl font-bold" value={draft} onValueChange={setDraft} />
        </div>
        {!opening && method === "card" && <label className="space-y-1.5 text-sm font-semibold">
          {t("ledger.referenceTerminal")} ({t("common.optional")})
          <Input className="min-h-11 rounded-xl bg-muted/50" maxLength={100} value={reference} onChange={event => setReference(event.target.value)} />
        </label>}
        <label className="space-y-1.5 text-sm font-semibold">
          {t(opening ? "ledger.source" : "common.note")}
          {!opening && " (" + t("common.optional") + ")"}
          <Textarea className="rounded-xl bg-muted/50" required={opening} rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} />
        </label>
        </fieldset>
        {needsConfirmation && !locked && <p className="rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm text-muted-foreground">{t("tender.noRepeat")}</p>}
        {needsConfirmation && <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-muted/60 px-3.5 py-2 text-sm font-semibold">
          <input className="size-5 shrink-0 accent-primary" type="checkbox" checked={confirmed} disabled={!ready || locked} onChange={event => {
            if (event.target.checked && !tender.checkpoint(record)) return;
            setConfirmed(event.target.checked);
            if (event.target.checked) lock(true);
          }} />
          {t("ledger.received")}
        </label>}
        {amount != null && (balance < 0 ? <p role="alert" className="surface-danger px-3.5 py-2.5 text-sm font-semibold">{t("ledger.invalidBalance")}</p> :
          <div role="status" className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[hsl(var(--success-soft))] px-4 py-3 text-[hsl(var(--success))]">
            <span className="text-sm font-semibold">{t(opening ? "debts.balance" : "ledger.remaining")}</span>
            <bdi className="num text-xl font-bold">{money(balance)}</bdi>
          </div>)}
        {post.isError && <p role="alert" className="surface-danger px-3.5 py-2.5 text-sm font-medium">{explain(post.error)}</p>}
        {locked && <Link to="/cash-sessions" className="surface-warning flex min-h-11 items-center px-3.5 py-2 text-sm font-semibold text-warning underline">{t("tender.link")}</Link>}
        <DialogFooter className="sticky bottom-0 bg-card py-2">
          <Button variant="outline" disabled={post.isPending} onClick={onClose}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={!valid || post.isPending} onClick={() => {
            // Retries must keep the submitted effective date, even across midnight.
            if (opening) setDay(day);
            post.mutate();
          }}>
            {post.isPending ? t("common.loading") : opening ? t("common.save") : t("common.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
