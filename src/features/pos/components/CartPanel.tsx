import type { CardApproval } from "../hooks/useDiscountApproval";
import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import { CheckCircle2, CreditCard, UserRound, ArrowUpFromLine, BadgePercent, Banknote, CirclePause, Minus, Pencil, Plus, ReceiptText, StickyNote, Trash2, Undo2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/AmountInput";
import { QuantityInput } from "@/components/QuantityInput";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { ProductThumbnail } from "@/components/ProductThumbnail";
import { catalogImage, catalogName, stockLabel } from "@/utils/catalog";
import { fitsUnit, formatQuantity, measuredUnit, quantityDraft, readMoney, readQuantityDraft } from "@/utils/numbers";
import { cashRemaining, cashTenderOptions, cents, lineDiscountAmount, lineNetTotal, lineTotal, lineUnitPrice, lockedCashDisplay } from "../utils/cart";
import type { PosCart } from "../hooks/usePosCart";
import type { useCashReturn } from "../hooks/useCashReturn";
import type { CartLine } from "../types";
import type { Product } from "@/types";
import { availableQuantity } from "../utils/catalog";
import { CashCorrection } from "./CashCorrection";
import { NumericKeypad } from "./NumericKeypad";
import { DiscountDialog } from "./DiscountDialog";
import { CustomerCode, TicketAccountWarning } from "./CustomerPicker";
import { PaymentDialog } from "./PaymentDialog";

interface CartPanelProps {
  compactPayment?: boolean;
  storeReady: boolean;
  cart: PosCart;
  productsById: ReadonlyMap<string, Product>;
  cashReturn: ReturnType<typeof useCashReturn>;
  busy: boolean;
  acceptTender: boolean;
  reviewRequired: boolean;
  cardApproval?: CardApproval;
  heldCount?: number;
  claimEnded?: boolean;
  onHold: () => void;
  onResume: () => void;
  onClear: () => void;
  onComplete: () => void;
}

function describeLine(line: CartLine, { locale, t }: Pick<ReturnType<typeof useI18n>, "locale" | "t">) {
  const modifiers = line.modifiers.map(m => catalogName(m, locale)).join(" · ");
  const name = [stockLabel(catalogName(line.product, locale), line.product), modifiers].filter(Boolean).join(" · ");
  const reason = line.discount && t(`discount.reason.${line.discount.reasonCode}`);
  return { name: reason ? name + " · " + reason : name, modifiers, reason };
}

type LineAction = (line: CartLine, action: "remove" | "increase" | "decrease" | "quantity" | "discount", button?: HTMLButtonElement) => void;

const TicketLine = memo(function TicketLine({ line, onAction }: { line: CartLine; onAction: LineAction }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { name, modifiers, reason } = describeLine(line, { locale, t });
  const measured = measuredUnit(line.product.unit);
  const editLabel = measured ? t(line.product.unit === "kg" ? "measure.editWeight" : "measure.editVolume") : t("pos.qtySet");
  const discountValue = line.discount?.type === "fixed" ? line.discount.value : lineDiscountAmount(line);
  const image = line.product.imageUrl && catalogImage(line.product.imageUrl);
  const code = line.product.sku || line.product.barcode;
  const remove = () => onAction(line, "remove");
  return (
    <article className="till-line" data-wide={lineTotal(line) >= 10000 || undefined}>
      <button type="button" className="till-line-name"
        onClick={event => onAction(line, "quantity", event.currentTarget)}>
        <span className="sr-only">{locale === "ar" ? "تعديل " : "Edit "}</span>
        {image && <ProductThumbnail src={image} className="size-12 shrink-0 object-contain" />}
        <span className="min-w-0">
          <bdi className="block text-[1.0625rem] font-bold">{catalogName(line.product, locale)}</bdi>
          {modifiers && <span className="block text-sm">{modifiers}</span>}
          {code && <bdi className="block text-sm text-muted-foreground">{code}</bdi>}
          <span className="block text-sm text-muted-foreground">
            <bdi dir="ltr">{money(lineUnitPrice(line))}</bdi>
            {measured && <> / {t(line.product.unit === "kg" ? "products.unit.kg" : "products.unit.liter")}</>}
          </span>
        </span>
      </button>
      {reason && <div className="col-span-full order-last flex flex-wrap gap-x-2 font-medium [overflow-wrap:anywhere]">
        <span>{t("common.discount")} {line.discount?.type === "percentage" && <bdi dir="ltr">{line.discount.value}%</bdi>} · {reason}</span>
        <span>{t("common.quantity")} <bdi>{formatQuantity(line.quantity, line.product.unit, locale)}</bdi></span>
        {line.discount?.reasonCode === "other" && <bdi>{line.discount.reasonNote}</bdi>}
      </div>}
      <div className="till-line-actions">
        <div dir={measured ? undefined : "ltr"} className={measured ? "min-w-0 basis-full" : "inline-flex items-center rounded-xl bg-muted"}>
          {!measured && <Button size="icon" variant="ghost" className="size-11 hover:bg-card"
            aria-label={(locale === "ar" ? "إنقاص الكمية " : "Decrease quantity ") + name}
            disabled={line.quantity <= 1} onClick={() => onAction(line, "decrease")}><Minus /></Button>}
          <Button type="button" variant={measured ? "outline" : "ghost"}
            className={measured ? "min-h-12 w-full flex-wrap gap-1 whitespace-normal px-2 text-base" : "min-h-11 min-w-11 px-2 text-base font-bold"}
            aria-label={editLabel + " " + name + " · " + formatQuantity(line.quantity, line.product.unit, locale)}
            onClick={event => onAction(line, "quantity", event.currentTarget)}>
            <bdi className={measured ? "num text-xl font-bold [overflow-wrap:anywhere]" : "num"}>{formatQuantity(line.quantity, line.product.unit, locale)}</bdi>
            {measured && <span className="inline-flex min-w-0 items-center gap-1 text-primary [overflow-wrap:anywhere]"><Pencil aria-hidden />{editLabel}</span>}
          </Button>
          {!measured && <Button size="icon" variant="ghost" className="size-11 text-primary hover:bg-card"
            aria-label={(locale === "ar" ? "زيادة الكمية " : "Increase quantity ") + name}
            onClick={() => onAction(line, "increase")}><Plus /></Button>}
        </div>
        <div className="flex w-full flex-wrap items-center justify-end">
          <Button variant="ghost" className="min-h-11 min-w-11 px-1"
            aria-label={t("pos.discount") + " " + name + (line.discount ? " · " + money(discountValue) : "")} onClick={() => onAction(line, "discount")}>
            {line.discount ? <bdi className="num">{money(discountValue)}</bdi> : <BadgePercent />}
          </Button>
          <Button variant="ghost" size="icon" className="size-11 text-muted-foreground hover:text-destructive"
            aria-label={t("common.delete") + " " + name} onClick={remove}><Trash2 /></Button>
          <bdi dir="ltr" className="num text-lg font-bold">{money(lineNetTotal(line))}</bdi>
        </div>
      </div>
    </article>
  );
});

const TicketRows = memo(function TicketRows({ lines, onAction }: { lines: CartLine[]; onAction: LineAction }) {
  return lines.map(line => <TicketLine key={line.key} line={line} onAction={onAction} />);
});

export function CartPanel({ compactPayment, storeReady, cart, productsById, cashReturn, busy, acceptTender, reviewRequired, cardApproval, heldCount, claimEnded, onHold, onResume, onClear, onComplete }: CartPanelProps) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [dialog, setDialog] = useState<"clear" | "payment" | "note" | "quantity" | "discount">();
  const [paymentStart, setPaymentStart] = useState<"card" | "customer">();
  const [target, setTarget] = useState<CartLine>();
  const [draft, setDraft] = useState("");
  const [amount, setAmount] = useState(() => quantityDraft());
  const quantityButton = useRef<HTMLButtonElement>();
  const list = useRef<HTMLDivElement>(null);
  const prior = useRef(0);
  const count = cart.lines.length;
  const close = () => setDialog(undefined);
  const locked = cart.locked || cart.paidCash || busy;
  const value = readQuantityDraft(amount);
  const quantity = value && fitsUnit(value, target?.product.unit) ? value : null;
  const unit = target?.product.unit;
  const measuredEdit = dialog === "quantity" && target && measuredUnit(unit);
  const current = measuredEdit ? productsById.get(target.product.id) : undefined;
  const available = current ? availableQuantity(current, cart.lines, target?.key) : undefined;
  const preview = measuredEdit && quantity ? lineNetTotal({ ...target, quantity }) : undefined;
  const tooMuch = available != null && !!quantity && quantity > available;
  const canSaveQuantity = quantity && !locked && !tooMuch && (preview == null || Number.isFinite(preview));
  const outstanding = cashRemaining(cart.remainingDue, cart.cashReceived);
  const hasCash = cart.enabled.includes("cash");
  const removing = cart.pendingRemoval === undefined ? undefined : cart.payments[cart.pendingRemoval]?.method;
  const { disabledMethod, action: cashAction } = cashReturn;
  const retryHandback = cashReturn.retryRead ?? (cashReturn.probeFailed ? cashReturn.retryProbe : undefined);
  const unsavedCash = cart.failedCash?.kind === "entry" ? cart.failedCash.cashText : undefined;
  const checkEntry = cashAction === "check";
  const showCash = (hasCash && cart.remainingDue > 0) || !!cart.cashText || cart.unconfirmedCash || !!cart.priorCashText || !!cart.failedCash || checkEntry;
  const previous = cart.priorCashText ? readMoney(cart.priorCashText)
    : unsavedCash !== undefined && cart.paidCash ? cart.cashReceived : undefined;
  const previousAmount = previous ? money(previous) : undefined;
  const remainingDue = money(cart.remainingDue);
  const returnTitle = useRef<HTMLHeadingElement>(null);
  const takePayment = acceptTender && !disabledMethod && !cart.accountBlocked;
  const takeCash = takePayment && cart.remainingDue > 0;
  const cashEntry = unsavedCash ?? cart.typingCashText ?? cart.cashText;
  const setCash = (value: string | number) => {
    if (takeCash && cashReturn.canEnter) cart.setCashReceived(value);
  };
  const awaitingCash = hasCash && !cart.cashText && !cart.paidCash && !cart.payments.length;
  const validCash = readMoney(cart.cashText) != null;
  const discount = (cents(cart.subtotal) - cents(cart.total)) / 100;
  const clearLabel = t(claimEnded ? "pos.claim.clear" : cart.heldLabel ? "pos.returnHeld" : "pos.clearCart");
  const canClear = !locked && count > 0;
  const methodsDisabled = !count || busy || cart.unconfirmedCash || cart.paidCash || !!cart.priorCashText || cashReturn.blocked || (!cart.locked && (!acceptTender || !cart.enabled.length));
  const canHold = count > 0 && !reviewRequired && !locked && !cart.heldLabel;
  const key = target?.key;
  const targetName = target && (dialog === "quantity" || dialog === "discount") ? describeLine(target, { locale, t }).name : "";

  // The fieldset locks all row controls together. Reused rows must still act on
  // the latest committed ticket, including a new lock or the last item on a hold.
  const currentTicket = useRef({ cart, locked });
  useLayoutEffect(() => { currentTicket.current = { cart, locked }; });
  const onLineAction = useCallback<LineAction>((line, action, button) => {
    const { cart, locked } = currentTicket.current;
    if (locked) return;
    if (action === "remove") {
      if (cart.lines.length === 1 && cart.heldLabel) setDialog("clear");
      else cart.removeLine(line.key);
    } else if (action === "increase" || action === "decrease") {
      cart.updateQuantity(line.key, action === "increase" ? 1 : -1);
    } else {
      if (action === "quantity") {
        quantityButton.current = button;
        setAmount(quantityDraft(line.product.unit, line.quantity));
      }
      setTarget(line);
      setDialog(action);
    }
  }, []);

  useLayoutEffect(() => {
    if (list.current && count > prior.current) list.current.scrollTop = list.current.scrollHeight;
    prior.current = count;
  }, [count]);

  const hold = (
    <button type="button" className="pos-action-secondary" disabled={!canHold} onClick={onHold}>
      <CirclePause />{compactPayment ? <span className="sr-only">{t("pos.holdCart")}</span> : t("pos.holdCart")}
    </button>
  );
  const clear = (
    <button type="button" className="pos-action-secondary" title={clearLabel} disabled={!canClear} onClick={() => setDialog("clear")}>
      <Trash2 /><span className={!compactPayment && (cart.heldLabel || claimEnded) ? undefined : "sr-only"}>{clearLabel}</span>
    </button>
  );
  const otherMethods = (
    <button type="button" className="pos-action-secondary" disabled={methodsDisabled}
      onClick={() => { setPaymentStart(undefined); setDialog("payment"); }}><Wallet />
      {t(!removing ? "pos.otherMethods" : removing === "debt" || removing === "store_credit" ? "pos.reviewAmount" : "pos.reviewPart")}
      {!!cart.payments.length && <bdi className="whitespace-nowrap">({cart.payments.length})</bdi>}</button>
  );

  return (
    <section className="till-ticket" aria-label={t("pos.cart")}>
      <header className="till-head till-actions">
        <h2 className="min-w-0 flex-1 font-bold [overflow-wrap:anywhere]">
          {cart.heldLabel || (locale === "ar" ? "الفاتورة" : "Ticket")} <span className="rounded-full bg-primary-soft px-2 text-sm text-primary">{count}</span>
        </h2>
        {!compactPayment && hold}
        <Button variant="ghost" className="h-11 min-w-11 px-2" disabled={busy} onClick={onResume} aria-keyshortcuts="F4">
          <ArrowUpFromLine />{t("pos.resumeHeld")} <bdi>{heldCount ?? "—"}</bdi>
        </Button>
        <div className="till-tools">
          <Button variant="secondary" className="min-h-11 flex-1 whitespace-normal px-1" disabled={locked || methodsDisabled || !!cart.customerId || !takePayment || !cart.remainingDue}
            onClick={() => { setPaymentStart("customer"); setDialog("payment"); }}>
            <UserRound />{locale === "ar" ? "زبون" : "Customer"}
          </Button>
          <Button variant="outline" className="h-11 min-w-11 px-2" disabled={!count || locked} onClick={() => { setTarget(undefined); setDialog("discount"); }}>
            <BadgePercent />{t("pos.discount")}
          </Button>
          <Button variant="ghost" size="icon" className="size-11" disabled={!count || busy || cashReturn.blocked} aria-label={t("common.note")}
            onClick={() => { setDraft(cart.note); setDialog("note"); }}>
            <StickyNote className={cart.note ? "text-primary" : ""} />
          </Button>
          {!compactPayment && clear}
        </div>
      </header>

      <div ref={list} data-testid="ticket-lines" className="till-lines scroll-soft">
        {!count && <div className="flex h-full min-h-[86px] flex-col items-center justify-center gap-2 px-3 text-center text-muted-foreground">
          <ReceiptText aria-hidden className="size-7" />
          <span>{t("pos.emptyCart")}</span>
        </div>}
        {!!count && <fieldset disabled={locked} className="min-w-0" aria-label={t("pos.cart")}>
          <TicketRows lines={cart.lines} onAction={onLineAction} />
        </fieldset>}
        {cart.undo && <Button disabled={busy} variant="outline" className="sticky bottom-1 mx-auto flex min-h-11" onClick={cart.undo}><Undo2 />{t("pos.undoRemove")}</Button>}
        {cart.note && <p className="px-3 py-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{cart.note}</p>}
        {cart.customerId && <div className="sticky bottom-0 flex items-center gap-2 border-t bg-background px-3 py-1 text-sm">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 break-words font-medium">
            <bdi>{cart.customer.data?.name ?? t("pos.selectCustomer")}</bdi>
            <CustomerCode id={cart.customerId} />
            {cart.customer.data?.phone && <bdi dir="ltr" className="num text-muted-foreground">{cart.customer.data.phone}</bdi>}
          </div>
          {!locked && <Button variant="ghost" className="min-h-11" onClick={() => cart.setCustomerId()}>{t("pos.detachCustomer")}</Button>}
        </div>}
        {!!cart.payments.length && <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-sm">
          {cart.payments.map((p, i) => <span key={i}>{t(`receipt.method.${p.method}`)} <bdi>{money(p.amount)}</bdi></span>)}
          <span className="font-medium">{t("common.total")} <bdi>{money(cart.total)}</bdi></span>
        </div>}
      </div>

      <div data-scan-feedback="" />
      <div className="till-payment">
        <div className="till-amounts" aria-live="polite">
          {cart.paidCash && !takePayment && !previousAmount ? (
            <div className="col-span-full">
              <span>{t(cashAction === "return" ? "pos.returnFullCash" : "pos.cashTender")}</span>
              <bdi className="num">{validCash ? money(cart.cashReceived) : "—"}</bdi>
            </div>
          ) : <>
            {discount > 0 && <small className="text-muted-foreground">
              <span>{t("common.discount")}</span>
              <bdi dir="ltr" className="num">{money(discount)}</bdi>
            </small>}
            <div>
              <span>{t("pos.saleDue")}</span>
              <bdi className="num">{remainingDue}</bdi>
            </div>
            {previousAmount ? <div>
              <span>{locale === "ar" ? "المبلغ السابق" : "Previous entry"}</span>
              <bdi className="num">{previousAmount}</bdi>
            </div> : (outstanding > 0 || cart.paidCash) && <div aria-hidden={awaitingCash || undefined}
              className={awaitingCash ? "invisible" : validCash && !outstanding ? "till-change" : cart.cashText ? "till-short" : "text-muted-foreground"}>
              <span className="till-result-label" data-alternate={t(outstanding > 0 ? "pos.changeBack" : "pos.stillDue")}>
                <span>{t(outstanding > 0 ? "pos.stillDue" : "pos.changeBack")}</span>
              </span>
              <bdi className="num" data-testid={awaitingCash ? undefined : "change-due"}>
                {awaitingCash ? "\u00a0" : cart.cashText && !validCash ? "—" : money(outstanding || cart.changeDue)}
              </bdi>
            </div>}
          </>}
        </div>
        {showCash && cashAction === "return" &&
          <Button variant="outline" className="till-return-cash h-auto min-h-11 whitespace-normal" onClick={cashReturn.show}>{t("pos.clearTender")}</Button>}
        {!compactPayment && <div className="till-methods till-actions">
          {hasCash && <button type="button" className="till-cash-method" disabled={!takeCash} onClick={() => document.getElementById("cash-received")?.focus()}>
            <Banknote />{t("receipt.method.cash")}
          </button>}
          {cart.enabled.includes("card") && <button type="button" disabled={methodsDisabled || !takePayment || !cart.remainingDue || !!removing}
            onClick={() => { setPaymentStart("card"); setDialog("payment"); }}><CreditCard />{t("receipt.method.card")}</button>}
          {otherMethods}
        </div>}
        {cart.accountBlocked && <TicketAccountWarning cart={cart} />}
        {cashReturn.retryRead && cashAction !== "confirm" && dialog !== "payment" && <Button variant="outline" className="min-h-11" onClick={cashReturn.retryRead}>
          {t("common.retry")}
        </Button>}
        {storeReady && disabledMethod && <p role="alert" className="text-sm font-semibold text-destructive">{t("pos.disabledTender")} · {t(`receipt.method.${disabledMethod}`)}</p>}
        {showCash && <>
          <div className="till-cash" data-wide={cart.total >= 10000 || cashEntry.length > 7 || undefined}>
            <label htmlFor="cash-received" className="inline-flex items-center gap-1.5 font-semibold">
              <Banknote className="size-5" />{t("pos.cashTender")}
            </label>
            <AmountInput id="cash-received" className="h-12 text-xl font-semibold" value={takeCash ? cashEntry : lockedCashDisplay(cashEntry)} placeholder="0.00"
              disabled={!takeCash} onValueChange={setCash} onFocus={event => event.target.select()}
              onKeyDown={event => {
                if (event.key === "Enter") event.preventDefault();
                else cart.rememberCashEntry(event.nativeEvent);
              }} />
            <NumericKeypad disabled={!takeCash} value={cart.cashText} onChange={setCash} triggerClassName="size-11" />
          </div>
          {unsavedCash !== undefined ? <>
            <p role="alert" className="text-destructive">{t("pos.keepCashOpen")}</p>
            <Button variant="outline" className="min-h-11" disabled={!cashReturn.canRetry}
              onClick={cashReturn.retryEntry}>{t("common.retry")}</Button>
          </> : !busy && (cashReturn.canCorrectEntry || checkEntry || cashReturn.failedCorrection !== undefined) ?
            <CashCorrection key={cashReturn.claim ?? cart.commandId} legacy={checkEntry} failedAmount={cashReturn.failedCorrection} canRetry={cashReturn.canRetry}
              inlineEntry={takeCash} previous={previousAmount} remainingDue={remainingDue}
              choice={takeCash && cashReturn.canEnter && cart.cashChoice && cart.priorCashText ? {
                previous: cart.priorCashText, candidate: cart.cashChoice, formatted: money(Number(cart.cashChoice)),
              } : undefined}
              storageFailed={cart.storageFailed || cashReturn.failed} onResolve={cashReturn.correctEntry} />
          : !disabledMethod && cart.remainingDue > 0 && <div className="till-notes">
            {cashTenderOptions(cart.remainingDue).slice(0, 3).map((amount, index) =>
              <button key={amount} type="button" className="cash-chip" disabled={!takeCash}
                aria-pressed={cart.cashReceived === amount} onClick={() => setCash(amount)}>
                {index === 0 ? (locale === "ar" ? "بالضبط" : <span>Exact<span className="till-exact-detail"> amount</span></span>) : <bdi dir="ltr" className="num">{money(amount)}</bdi>}
              </button>)}
          </div>}
        </>}
        {storeReady && !cart.enabled.length && <p className="text-sm text-destructive">{t("pos.noEnabled")}</p>}
        <div className={compactPayment ? "till-actions compact-actions" : "till-actions"}>
          {compactPayment && <>{hold}{otherMethods}{clear}</>}
          <button type="button" className="pos-action-primary" aria-keyshortcuts="F8" onClick={onComplete} disabled={busy || !cart.canComplete}>
            <CheckCircle2 />{t("pos.complete")} <kbd aria-hidden="true" className="hidden rounded border border-current/30 px-1.5 text-xs lg:inline-block">F8</kbd>
          </button>
        </div>
      </div>

      {dialog === "payment" && <PaymentDialog start={paymentStart} cardApproval={cardApproval} cart={cart} acceptTender={takePayment && !busy}
        retryRead={cashReturn.retryRead} close={close} />}
      {dialog === "discount" && <DiscountDialog open title={targetName ? t("pos.discount") + " · " + targetName : t("pos.discount")}
        current={key ? target?.discount : cart.orderDiscount} maximumFixed={target ? lineTotal(target) : cart.lines.reduce((sum, line) => sum + cents(lineNetTotal(line)), 0) / 100}
        onClose={close} onApply={value => {
          if (key) cart.applyLineDiscount(key, value);
          else cart.applyOrderDiscount(value);
          close();
        }} />}
      {(dialog === "quantity" || dialog === "note") && <Dialog open onOpenChange={open => { if (!open) close(); }}>
        <DialogContent className="max-w-sm max-sm:w-[calc(100%-1rem)] max-sm:bottom-2 max-sm:rounded-b-3xl" onCloseAutoFocus={event => {
          if (dialog === "quantity" && quantityButton.current?.isConnected) {
            event.preventDefault();
            quantityButton.current.focus();
          }
        }}>
          <DialogHeader><DialogTitle>{dialog === "note" ? t("common.note") : t("pos.qtySet") + " · " + targetName}</DialogTitle></DialogHeader>
          <form className="grid gap-4" onSubmit={event => {
            event.preventDefault();
            if (dialog === "quantity") {
              if (!canSaveQuantity || !key) return;
              cart.setQuantity(key, quantity);
            } else if (cashReturn.canProceed()) cart.setNote(draft.trim());
            close();
          }}>
            {dialog === "note"
              ? <Textarea dir="auto" autoFocus value={draft} onChange={e => setDraft(e.target.value)} maxLength={2000} aria-label={t("common.note")} />
              : <div className="grid gap-2">
                <QuantityInput autoFocus unit={unit} value={amount} label={t("common.quantity")} nameDetail={targetName}
                  onFocus={e => e.target.select()} onValueChange={setAmount}
                  aria-invalid={tooMuch || (!!value && !quantity)} className="h-12 text-xl md:text-xl" />
                {!!value && !quantity && <p role="alert">{t("pos.wholeUnits")}</p>}
                {preview != null && Number.isFinite(preview) && quantity && <p aria-live="polite" className="flex flex-wrap justify-between gap-2 font-semibold">
                  <bdi>{formatQuantity(quantity, unit, locale)}</bdi>
                  <bdi>{money(preview)}</bdi>
                </p>}
                {tooMuch && <p role="alert" className="text-destructive">{t("pos.insufficient")} {t("products.available")} <bdi>{formatQuantity(Math.max(0, available), unit, locale)}</bdi></p>}
              </div>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={dialog === "quantity" && !canSaveQuantity}>{t("common.save")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>}
      <AlertDialog key={cashReturn.claim} open={cashAction === "confirm" && !busy}>
        <AlertDialogContent onEscapeKeyDown={event => event.preventDefault()} onOpenAutoFocus={event => {
          event.preventDefault();
          returnTitle.current?.focus();
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle ref={returnTitle} tabIndex={-1}>
              {locale === "ar" ? "هل أعدت النقد للزبون؟" : "Did you return the cash?"}</AlertDialogTitle>
            {(cart.storageFailed || cashReturn.failed) && <p role="alert" className="text-destructive">{t("pos.storageFailed")} {t("pos.keepCashOpen")}</p>}
            {retryHandback ? <Button className="min-h-11" onClick={retryHandback}>{t("common.retry")}</Button>
              : cashReturn.awaitingOwner && <p role="status">{t("pos.finishOtherTab")}</p>}
            <AlertDialogDescription>{t("pos.cashTender")} <bdi className="num font-semibold">{money(cart.cashReceived)}</bdi>
              <span className="block">{locale === "ar" ? "تأكّد من المبلغ ولا ترجعه مرّتين." : "Check the amount. Don’t return it twice."}</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <Button className="h-auto min-h-11 whitespace-normal" variant="outline" disabled={busy || !cashReturn.canKeep} onClick={() => cashReturn.decide("held")}>
              {locale === "ar" ? "النقد لسه معي" : "I still have the cash"}
            </Button>
            <Button className="h-auto min-h-11 whitespace-normal" disabled={busy || !cashReturn.canReturn} onClick={() => cashReturn.decide("clear")}>
              {t("pos.returnedTender")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={dialog === "clear"} onOpenChange={open => { if (!open) close(); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("pos.unpaid")}</AlertDialogTitle>
            <AlertDialogDescription>{t(claimEnded ? "pos.claim.ended" : cart.heldLabel ? "pos.removePending" : "pos.void.confirmHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{locale === "ar" ? "العودة للفاتورة" : "Back to ticket"}</AlertDialogCancel>
            <AlertDialogAction disabled={!canClear} onClick={onClear}>{t(claimEnded ? "pos.claim.clear" : cart.heldLabel ? "pos.claim.unpaid" : "pos.clearCart")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
