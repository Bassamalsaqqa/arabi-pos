import type { CardApproval } from "../hooks/useDiscountApproval";
import { useEffect, useState } from "react";
import { openTender } from "@/services/tenderLock";
import { ticketClosed } from "@/services/ticketStorage";
import { Banknote, CreditCard, Trash2, UserRound, Wallet } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { readMoney } from "@/utils/numbers";
import type { PaymentMethod } from "@/types";
import type { PosCart } from "../hooks/usePosCart";
import { accountIssue, accountLimits, cents } from "../utils/cart";
import { useTicketCustomer } from "../hooks/useTicketCustomer";
import { unconfirmed } from "../types";
import { CustomerPicker, TicketAccountWarning } from "./CustomerPicker";
import { TerminalConfirmation } from "./TerminalConfirmation";

const icons = { cash: Banknote, card: CreditCard, debt: UserRound, store_credit: Wallet };

export function PaymentDialog({ start, cart, close, acceptTender, cardApproval, retryRead }: {
  start?: "card" | "customer";
  cardApproval?: CardApproval;
  cart: PosCart;
  close: () => void;
  acceptTender: boolean;
  retryRead?: () => void;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const offline = useNetworkStatus().status === "offline";
  const [selectedId, setSelectedId] = useState<string>();
  const [linking, setLinking] = useState(start === "customer");
  const accountId = cart.customerId ?? selectedId;
  const customer = useTicketCustomer(accountId);
  const selected = customer.isSuccess && !customer.isFetching && customer.data?.id === accountId ? customer.data : null;
  const [method, setMethod] = useState<PaymentMethod>(start === "card" ? "card" : cart.enabled.find(m => m !== "cash") ?? "cash");
  const [terminal, setTerminal] = useState(unconfirmed);
  const [draft, setDraft] = useState(cart.remainingDue.toFixed(2));
  const remove = cart.pendingRemoval;
  const removing = remove !== undefined ? cart.payments[remove] : undefined;
  const removingAccount = removing?.method === "debt" || removing?.method === "store_credit";
  const [interrupted, setInterrupted] = useState(remove !== undefined);
  const [retryRemoval, setRetryRemoval] = useState(false);
  const [failed, setFailed] = useState<false | "storage" | "payment">(false);
  const [access, setAccess] = useState<boolean>();
  // A reversal rotates the command and may assign a legacy basket its first ID.
  // Keep the same terminal lock until this dialog closes.
  const [initial] = useState({ commandId: cart.commandId, ticketId: cart.ticketId });
  useEffect(() => openTender(cart.scope, initial.commandId, acquired => {
    setAccess(acquired && !ticketClosed(cart.scope, initial.ticketId));
  }), [cart.scope, initial]);
  const amount = readMoney(draft) ?? 0;
  const customerMethod = method === "debt" || method === "store_credit";
  const exceeds = customerMethod && selected && accountIssue(
    [...cart.payments, { method, amount, customerId: selected.id }], selected.id, accountLimits(selected));
  const needsApproval = method === "card" && cardApproval && !terminal.terminalConfirmed && !cardApproval.allows(amount);
  const exclusive = !!access && !cart.otherPayment && !cart.tenderReadFailed && !cart.stale && !retryRead;
  const confirmed = method === "card" && terminal.terminalConfirmed;
  const eligible = exclusive && remove === undefined && acceptTender && !linking && amount > 0 && amount <= cart.remainingDue
    && !exceeds && (!(customerMethod || cart.customerId) || !!selected)
    && cart.enabled.includes(method)
    && cart.payments.length < 10 && (cart.payments.length < 9 || amount === cart.remainingDue);
  // A payment already approved on the terminal must remain recordable even if a
  // background account refresh later blocks collecting any further funds.
  const valid = !offline && (confirmed ? exclusive : eligible && method !== "card");
  const savePayment = (proof = terminal, checkpoint = false) => {
    if ((!eligible && !(exclusive && confirmed && !checkpoint)) || (method === "card" && !proof.terminalConfirmed)) return;
    const accepted = cart.addSplitPayment({
      method, amount,
      ...(customerMethod ? { customerId: selected?.id } : {}),
      ...(method === "cash" ? { tenderedAmount: amount, changeAmount: 0 } : {}),
      ...(method === "card" ? { ...proof, terminalReference: proof.terminalReference.trim() || undefined } : {}),
    }, checkpoint, selected);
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
    if (reversed) setSelectedId(undefined);
    if (reversed) setDraft(((cents(cart.remainingDue) + cents(removing.amount)) / 100).toFixed(2));
    setInterrupted(false);
    setRetryRemoval(false);
    setFailed(false);
    setTerminal(unconfirmed);
  };
  return (
    <Dialog open onOpenChange={next => { if (!next && !confirmed && remove === undefined) close(); }}>
      <DialogContent className="max-h-[94dvh] grid-rows-[auto_minmax(6rem,1fr)_auto] gap-3 [overflow-wrap:anywhere]">
        <DialogHeader className="pe-8">
          <DialogTitle>{t(linking ? "pos.linkCustomer" : "pos.otherMethods")}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-baseline gap-x-2 text-base">
            {t("pos.split.remaining")} <bdi className="num text-xl font-bold text-foreground">{money(cart.remainingDue)}</bdi>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto p-1">
          {cart.payments.length > 0 && <div className="divide-y border-b">
            {cart.payments.map((p, i) => <div key={i} className="flex items-center gap-3 py-1">
              <div className="min-w-0 flex-1">
                {t(`receipt.method.${p.method}`)}
                {p.terminalReference && <bdi className="ms-2 text-sm text-muted-foreground">{p.terminalReference}</bdi>}
              </div>
              <bdi className="num max-w-[45%] font-semibold">{money(p.amount)}</bdi>
              <Button variant="ghost" size="icon" className="size-11 shrink-0" disabled={!exclusive || confirmed || remove !== undefined}
                onClick={() => { if (exclusive && cart.beginRemoval(i) !== true) setFailed("storage"); }}
                aria-label={t("pos.split.remove") + " " + t(`receipt.method.${p.method}`) + " " + money(p.amount)}><Trash2 /></Button>
            </div>)}
          </div>}
          {retryRead ? <p role="alert" className="font-medium text-destructive">{t("pos.unreadableSale")}. {t("pos.keepCashOpen")}</p>
            : access === undefined ? <p role="status">{t("pos.savingTerminal")}</p>
            : access && cart.accountBlocked ? <TicketAccountWarning cart={cart} />
            : (!access || (!acceptTender && !(offline && confirmed))) && <p role="alert" className="text-sm font-medium text-warning">{t(!access || cart.otherPayment ? "pos.finishOtherTab" : "pos.blockedPayment")}</p>}
          {confirmed && <p role="status" className="font-medium">
            {retryRead || failed || !exclusive
              ? (locale === "ar" ? "لا تمرّر البطاقة مرة ثانية." : "Do not run the card again.")
              : t(offline ? "pos.cardHeldOffline" : "pos.cardPending")} <bdi>{terminal.terminalReference}</bdi>
          </p>}
          {failed && !retryRead && <p role="alert" className="text-sm text-destructive">{t(failed === "storage" ? "pos.storageFailed" : "pos.checkPayment")}</p>}
          {cart.remainingDue > 0 && <fieldset disabled={!acceptTender || !exclusive || confirmed} className="min-w-0 space-y-4">
            {!(linking && start === "customer") && <div role="group" aria-label={t("pos.split.method")} className="grid grid-cols-2 gap-2">
              {cart.enabled.map(key => {
                const Icon = icons[key];
                return <Button key={key} variant="outline" aria-pressed={method === key}
                  className="min-h-12 justify-start whitespace-normal px-2 text-start text-base aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:font-bold"
                  onClick={() => { setMethod(key); setTerminal(unconfirmed); setFailed(false); setSelectedId(undefined); setLinking(false); }}>
                  <Icon />{t(`receipt.method.${key}`)}
                </Button>;
              })}
            </div>}
            {!customerMethod && !cart.customerId && !cart.locked && !linking &&
              <Button variant="ghost" className="min-h-11" onClick={() => setLinking(true)}><UserRound />{t("pos.linkCustomer")}</Button>}
            {(customerMethod || linking || !!cart.customerId) && (accountId && !selected
              ? customer.isPending || customer.isFetching ? <p role="status">{t("common.loading")}</p>
                : !cart.customerId && <Button variant="outline" onClick={() => setSelectedId(undefined)}>{t("pos.checkCredit")}</Button>
              : <CustomerPicker customer={selected} locked={!!cart.customerId} onChange={c => setSelectedId(c?.id)}
                  selectLabel={method === "debt" ? t("pos.chooseAccount") : undefined} />)}
            {!linking && <>
              <div className="space-y-1.5">
                <Label htmlFor="split-amount">{t(method === "debt" ? "pos.debtAmount" : "pos.split.amount")}</Label>
                <AmountInput id="split-amount" className="h-12 text-xl font-bold" value={draft}
                  onFocus={e => e.target.select()} onValueChange={next => { setDraft(next); setTerminal(unconfirmed); setFailed(false); }} />
                <p className="text-sm text-muted-foreground">{t(method === "debt" ? "pos.debtHint" : "pos.partsExact")}</p>
              </div>
              {method === "card" && (eligible || confirmed) && !needsApproval && <TerminalConfirmation amount={money(amount)} value={terminal} onChange={next => {
                if (next.terminalConfirmed && !eligible) {
                  setFailed("payment");
                  return;
                }
                setTerminal(next);
                if (next.terminalConfirmed) savePayment(next, true);
              }} />}
              {!cart.accountBlocked && (amount > cart.remainingDue || exceeds) && <p className="text-sm text-destructive" role="alert">{t(exceeds ? "pos.checkCredit" : "pos.checkPayment")}</p>}
            </>}
          </fieldset>}
        </div>
        <DialogFooter className="flex-row flex-wrap [&>button]:w-auto [&>button]:max-w-full [&>button]:whitespace-normal max-sm:[&>button]:grow">
          {!confirmed && <Button variant="outline" onClick={close}>{t("common.close")}</Button>}
          {/* Refresh the existing journals only. Keep the lock and terminal proof until explicit recording. */}
          {retryRead && <Button type="button" onClick={retryRead}>{t("common.retry")}</Button>}
          {offline && confirmed && <Button variant="outline" disabled={!exclusive} onClick={() => savePayment()}>{t("pos.reviewTicket")}</Button>}
          {linking ? <Button disabled={!selected || !exclusive || !acceptTender} onClick={() => {
            if (!selected) return;
            cart.setCustomerId(selected.id);
            close();
          }}>{t("pos.attachCustomer")}</Button> : cart.remainingDue > 0 && (needsApproval
            ? <Button disabled={!eligible} onClick={() => cardApproval.request(amount)}>{t("approval.request")}</Button>
            : <Button disabled={!valid} onClick={() => savePayment()}>{t(method === "debt" ? "pos.addToAccount" : "pos.applyPart")} · <bdi>{money(amount)}</bdi></Button>)}
        </DialogFooter>
        <AlertDialog open={!!removing && exclusive}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t(removingAccount ? "pos.discardAccount" : "pos.discardPart")}</AlertDialogTitle>
              <AlertDialogDescription className="break-words">
                {removing && <>
                  <bdi className="mb-2 block font-semibold text-foreground">
                    {t(`receipt.method.${removing.method}`)} · {money(removing.amount)} {removing.terminalReference}
                  </bdi>
                  {retryRemoval ? <span className="text-destructive" role="alert">{t(`pos.removeRetry.${removing.method}`)}</span>
                    : t(interrupted ? `pos.removeCheck.${removing.method}` : `pos.discardWarning.${removing.method}`)}
                </>}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              {!retryRemoval && <AlertDialogCancel onClick={() => endRemoval(false)}>
                {t(!interrupted ? "common.cancel" : removingAccount ? "pos.keepAmount" : "pos.removeKeep")}
              </AlertDialogCancel>}
              <AlertDialogAction onClick={() => endRemoval(true)}>{t(retryRemoval ? "pos.retrySave" : "pos.split.remove")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
