import type { CardApproval } from "../hooks/useDiscountApproval";
import { useEffect, useState } from "react";
import { openTender } from "@/services/tenderLock";
import { Banknote, CreditCard, Trash2, UserRound, Wallet } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { readMoney } from "@/utils/numbers";
import type { PaymentMethod } from "@/types";
import type { PosCart } from "../hooks/usePosCart";
import { cents } from "../utils/cart";
import { unconfirmed } from "../types";
import { CustomerPicker } from "./CustomerPicker";
import { TerminalConfirmation } from "./TerminalConfirmation";

const icons = { cash: Banknote, card: CreditCard, debt: UserRound, store_credit: Wallet };

export function PaymentDialog({ cart, close, acceptTender, cardApproval }: { cardApproval?: CardApproval; cart: PosCart; close: () => void; acceptTender: boolean }) {
  const { t } = useI18n();
  const money = useMoney();
  const [method, setMethod] = useState<PaymentMethod>(cart.enabled.find(m => m !== "cash") ?? "cash");
  const [terminal, setTerminal] = useState(unconfirmed);
  const [draft, setDraft] = useState(cart.remainingDue.toFixed(2));
  const remove = cart.pendingRemoval;
  const removing = remove !== undefined ? cart.payments[remove] : undefined;
  const [interrupted] = useState(remove !== undefined);
  const [retryRemoval, setRetryRemoval] = useState(false);
  const [failed, setFailed] = useState<false | "storage" | "payment">(false);
  const [access, setAccess] = useState<boolean>();
  const [initial] = useState(cart.commandId);
  useEffect(() => openTender(cart.scope, initial, setAccess), [cart.scope, initial]);
  const amount = readMoney(draft) ?? 0;
  const customerMethod = method === "debt" || method === "store_credit";
  const applied = cart.payments.filter(p => p.method === method).reduce((sum, p) => sum + cents(p.amount), 0);
  const exceeds = customerMethod && !!cart.customer.data
    && applied + cents(amount) > cents(method === "debt" ? cart.policy.debtCapacity : cart.policy.availableCredit);
  const needsApproval = method === "card" && cardApproval && !terminal.terminalConfirmed && !cardApproval.allows(amount);
  const exclusive = !!access && !cart.otherPayment && !cart.stale;
  const confirmed = method === "card" && terminal.terminalConfirmed;
  const eligible = exclusive && remove === undefined && acceptTender && amount > 0 && amount <= cart.remainingDue && !exceeds && (!customerMethod || !!cart.customer.data)
    && cart.enabled.includes(method)
    && cart.payments.length < 10 && (cart.payments.length < 9 || amount === cart.remainingDue);
  const valid = eligible && (method !== "card" || terminal.terminalConfirmed);
  const savePayment = (proof = terminal, checkpoint = false) => {
    if (!eligible || (method === "card" && !proof.terminalConfirmed)) return;
    const accepted = cart.addSplitPayment({
      method, amount,
      ...(customerMethod ? { customerId: cart.customerId } : {}),
      ...(method === "cash" ? { tenderedAmount: amount, changeAmount: 0 } : {}),
      ...(method === "card" ? { ...proof, terminalReference: proof.terminalReference.trim() || undefined } : {}),
    }, checkpoint);
    if (accepted === true) {
      setFailed(false);
      if (!checkpoint) close();
    } else setFailed(accepted === "storage" ? "storage" : "payment");
  };
  const endRemoval = (reversed: boolean) => {
    if (!exclusive || !removing || (!reversed && retryRemoval)) return;
    if (cart.finishRemoval(reversed) !== true) {
      if (reversed) setRetryRemoval(true);
      else setFailed("storage");
      return;
    }
    if (reversed) setDraft(((cents(cart.remainingDue) + cents(removing.amount)) / 100).toFixed(2));
    setRetryRemoval(false);
    setFailed(false);
    setTerminal(unconfirmed);
  };
  return (
    <Dialog open onOpenChange={next => { if (!next && !confirmed && remove === undefined) close(); }}>
      <DialogContent className="max-h-[94dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-4 sm:p-6">
        <DialogHeader className="pe-8">
          <DialogTitle>{t("pos.otherMethods")}</DialogTitle>
          <DialogDescription>{t("pos.split.remaining")} · <bdi className="num font-bold text-foreground">{money(cart.remainingDue)}</bdi></DialogDescription>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto overscroll-contain p-1">
          {cart.payments.length > 0 && <div className="divide-y rounded-xl border px-3">
            {cart.payments.map((p, i) => <div key={i} className="flex items-center gap-3 py-1">
              <div className="min-w-0 flex-1">
                {t(`receipt.method.${p.method}`)}
                {p.terminalReference && <bdi className="ms-2 text-sm text-muted-foreground">{p.terminalReference}</bdi>}
              </div>
              <bdi className="num">{money(p.amount)}</bdi>
              <Button variant="ghost" size="icon" className="size-11" disabled={!exclusive || confirmed || remove !== undefined}
                onClick={() => { if (exclusive && cart.beginRemoval(i) !== true) setFailed("storage"); }}
                aria-label={t("pos.split.remove") + " " + t(`receipt.method.${p.method}`) + " " + money(p.amount)}><Trash2 /></Button>
            </div>)}
          </div>}
          {access === undefined ? <p role="status">{t("pos.savingTerminal")}</p>
            : (!access || !acceptTender) && <p role="alert" className="text-sm font-medium text-warning">{t(!access || cart.otherPayment ? "pos.finishOtherTab" : "pos.blockedPayment")}</p>}
          {confirmed && !failed && <p role="status" className="text-sm font-medium">{t("pos.cardPending")} <bdi>{terminal.terminalReference}</bdi></p>}
          {failed && <p role="alert" className="text-sm text-destructive">{t(failed === "storage" ? "pos.storageFailed" : "pos.checkPayment")}</p>}
          {cart.remainingDue > 0 && <fieldset disabled={!acceptTender || !exclusive || confirmed} className="space-y-4">
            <div role="group" aria-label={t("pos.split.method")} className="grid grid-cols-2 gap-2">
              {cart.enabled.map(key => {
                const Icon = icons[key];
                return <Button key={key} variant="outline" aria-pressed={method === key} className="h-12 justify-start aria-pressed:border-primary aria-pressed:bg-primary/10"
                  onClick={() => { setMethod(key); setTerminal(unconfirmed); setFailed(false); }}>
                  <Icon />{t(`receipt.method.${key}`)}
                </Button>;
              })}
            </div>
            {customerMethod && (cart.customerId && !cart.customer.data
              ? cart.customer.isPending ? <p role="status">{t("common.loading")}</p>
                : <Button variant="outline" onClick={() => cart.setCustomerId()}>{t("pos.checkCredit")}</Button>
              : <CustomerPicker customer={cart.customer.data} locked={cart.payments.some(p => !!p.customerId)} onChange={c => cart.setCustomerId(c?.id)} />)}
            <div className="space-y-1.5">
              <Label htmlFor="split-amount">{t("pos.split.amount")}</Label>
              <AmountInput id="split-amount" className="h-12 text-xl font-bold" value={draft}
                onFocus={e => e.target.select()} onValueChange={next => { setDraft(next); setTerminal(unconfirmed); setFailed(false); }} />
              <p className="text-sm text-muted-foreground">{t("pos.partsExact")}</p>
            </div>
            {method === "card" && access && (acceptTender || terminal.terminalConfirmed) && !needsApproval && <TerminalConfirmation value={terminal} onChange={next => {
              if (next.terminalConfirmed && !eligible) {
                setFailed("payment");
                return;
              }
              setTerminal(next);
              if (next.terminalConfirmed) savePayment(next, true);
            }} />}
            {(amount > cart.remainingDue || exceeds) && <p className="text-sm text-destructive" role="alert">{t(exceeds ? "pos.checkCredit" : "pos.checkPayment")}</p>}
          </fieldset>}
        </div>
        <DialogFooter>
          {!confirmed && <Button variant="outline" onClick={close}>{t("common.close")}</Button>}
          {cart.remainingDue > 0 && (needsApproval
            ? <Button disabled={!eligible} onClick={() => cardApproval.request(amount)}>{t("approval.request")}</Button>
            : <Button disabled={!valid} onClick={() => savePayment()}>{t("pos.applyPart")} · <bdi>{money(amount)}</bdi></Button>)}
        </DialogFooter>
        <AlertDialog open={!!removing && exclusive}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("pos.discardPart")}</AlertDialogTitle>
              <AlertDialogDescription className="break-words">
                {removing && <bdi className="mb-2 block font-semibold text-foreground">
                  {t(`receipt.method.${removing.method}`)} · {money(removing.amount)} {removing.terminalReference}
                </bdi>}
                {retryRemoval ? <span className="text-destructive" role="alert">{t("pos.removeRetry")}</span>
                  : t(interrupted ? "pos.removeCheck" : "pos.discardWarning")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              {!retryRemoval && <AlertDialogCancel onClick={() => endRemoval(false)}>
                {t(interrupted ? "pos.removeKeep" : "common.cancel")}
              </AlertDialogCancel>}
              <AlertDialogAction onClick={() => endRemoval(true)}>{t(retryRemoval ? "pos.retrySave" : "pos.split.remove")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
