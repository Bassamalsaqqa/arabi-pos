import { catalogName } from "@/utils/catalog";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CreditCard,
  Coins,
  Minus,
  Pause,
  Percent,
  Plus,
  Receipt as ReceiptIcon,
  RotateCcw,
  UserCheck,
  WalletCards,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n/I18nProvider";
import type { Customer, DiscountInput, PaymentMethod } from "@/types";
import { cashRemaining, cashTenderOptions, lineDiscountAmount, lineNetTotal, lineTotal, lineUnitPrice } from "../utils/cart";
import type { CartLine, PendingPayment } from "../types";
import { AmountInput } from "@/components/AmountInput";
import { NumericKeypad } from "./NumericKeypad";
import { DiscountDialog } from "./DiscountDialog";

interface CartPanelProps {
  cart: CartLine[];
  customers: Customer[];
  orderDiscount?: DiscountInput;
  subtotal: number;
  total: number;
  cashText: string;
  cashReceived: number;
  changeDue: number;
  paymentMethod: PaymentMethod;
  customerId?: string;
  payments: PendingPayment[];
  paidSoFar: number;
  remainingDue: number;
  canComplete: boolean;
  isCompleting: boolean;
  heldCount: number;
  money: (amount: number) => string;
  onHold: () => void;
  onOpenHeldCarts: () => void;
  onVoid: () => void;
  onUpdateQuantity: (key: string, delta: number) => void;
  onRemoveLine: (key: string) => void;
  onOrderDiscountChange: (discount?: DiscountInput) => void;
  onLineDiscountChange: (key: string, discount?: DiscountInput) => void;
  onCashReceivedChange: (cashReceived: number | string) => void;
  onPaymentMethodChange: (method: PaymentMethod) => void;
  onCustomerChange: (customerId: string) => void;
  onAddSplitPayment: (method: PaymentMethod, amount: number, opts?: { customerId?: string; tenderedAmount?: number; changeAmount?: number }) => void;
  onRemoveSplitPayment: (index: number) => void;
  onComplete: () => void;
}

export function CartPanel({
  cart,
  customers,
  orderDiscount,
  subtotal,
  total,
  cashReceived,
  cashText,
  changeDue,
  paymentMethod,
  customerId,
  payments,
  paidSoFar,
  remainingDue,
  canComplete,
  isCompleting,
  heldCount,
  money,
  onHold,
  onOpenHeldCarts,
  onVoid,
  onUpdateQuantity,
  onRemoveLine,
  onOrderDiscountChange,
  onLineDiscountChange,
  onCashReceivedChange,
  onPaymentMethodChange,
  onCustomerChange,
  onAddSplitPayment,
  onRemoveSplitPayment,
  onComplete,
}: CartPanelProps) {
  const { t, locale } = useI18n();
  const copy = locale === "ar"
      ? {
          cashReceived: "المبلغ المستلم",
          exactAmount: "المبلغ المطلوب",
          remainingAmount: "المتبقي",
          changeDue: "الباقي",
        }
      : {
          cashReceived: "Cash received",
          exactAmount: "Exact amount",
          remainingAmount: "Remaining",
          changeDue: "Change due",
        };
  const remaining = cashRemaining(remainingDue, cashReceived);
  const tenderOptions = cashTenderOptions(remainingDue);
  const hasSplit = payments.length > 0;
  const isPartial = hasSplit && remainingDue > 0;
  const selectedCustomer = customers.find((customer) => customer.id === customerId);
  const creditAlreadyApplied = payments
    .filter((payment) => payment.method === "store_credit")
    .reduce((sum, payment) => sum + payment.amount, 0);
  const availableStoreCredit = cashRemaining(selectedCustomer?.storeCreditBalance ?? 0, creditAlreadyApplied);
  const creditNeeded = paymentMethod === "store_credit" ? remainingDue : 0;
  const creditInsufficient = paymentMethod === "store_credit" && (creditNeeded > availableStoreCredit || !customerId);

  const methodIcon = (m: PaymentMethod) =>
    m === "cash" ? <Coins className="h-3.5 w-3.5" />
      : m === "card" ? <CreditCard className="h-3.5 w-3.5" />
      : m === "store_credit" ? <WalletCards className="h-3.5 w-3.5" />
      : <UserCheck className="h-3.5 w-3.5" />;

  const handleAddSplit = () => {
    if ((paymentMethod === "debt" || paymentMethod === "store_credit") && !customerId) return;
    if (paymentMethod === "cash") {
      const amount = Math.min(remainingDue, Math.max(0, cashReceived));
      if (amount <= 0) return;
      onAddSplitPayment("cash", amount, { tenderedAmount: cashReceived, changeAmount: changeDue });
    } else {
      // For card/debt, add the full remaining as one split-payment slice.
      const amount = paymentMethod === "store_credit" ? Math.min(remainingDue, availableStoreCredit) : remainingDue;
      if (amount <= 0) return;
      onAddSplitPayment(paymentMethod, amount, paymentMethod === "debt" || paymentMethod === "store_credit" ? { customerId } : {});
    }
  };

  const [voidConfirmOpen, setVoidConfirmOpen] = useState(false);
  const [discountTarget, setDiscountTarget] = useState<"order" | string | null>(null);
  const discountLine = cart.find((line) => line.key === discountTarget);
  const debtMissingCustomer = paymentMethod === "debt" && !customerId;

  return (
    <aside className="till-ticket card-elevated flex flex-col min-h-0 overflow-hidden">
      {/* Header: cart title + quick actions (always visible) */}
      <div className="till-head shrink-0 p-2 border-b flex items-center justify-between gap-1">
        <div className="font-bold text-base">{t("pos.cart")}</div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" asChild className="gap-1 min-h-11 min-w-11">
            <Link to="/orders" aria-label={t("pos.viewOrders")}><ReceiptIcon className="h-4 w-4" /><span className="hidden sm:inline">{t("pos.viewOrders")}</span></Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={onOpenHeldCarts} className="gap-1 min-h-11">
            <RotateCcw className="h-4 w-4" /> {t("pos.resumeHeld")} {heldCount > 0 && <span className="num">({heldCount})</span>}
          </Button>
        </div>
      </div>

      {/* Scroll region — ONLY cart items + ticket-level discount.
          Everything checkout-related is pinned below so the cashier never scrolls
          to switch payment, enter cash, see total, or tap Complete Sale. */}
      <div data-testid="ticket-lines" className="flex-1 min-h-0 overflow-y-auto scroll-soft">
        <div className="p-3">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 gap-3">
              <div className="h-14 w-14 rounded-2xl bg-[hsl(var(--surface-soft))] flex items-center justify-center">
                <ReceiptIcon className="h-7 w-7 text-muted-foreground/70" />
              </div>
              <div className="text-sm font-medium text-muted-foreground max-w-[12rem]">
                {t("pos.emptyCart")}
              </div>
            </div>
          ) : (
            <ul className="space-y-2">
              {cart.map((line) => (
                <li key={line.key} className="rounded-xl border bg-card p-3 hover:border-primary/30 transition-colors">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm truncate">{catalogName(line.product, locale)}</div>
                      {line.modifiers.length > 0 && (
                        <div className="text-xs text-muted-foreground mt-0.5 truncate">
                          {line.modifiers.map((modifier) => modifier.name).join(" • ")}
                        </div>
                      )}
                      <div className="text-xs text-muted-foreground mt-1 num">
                        {money(lineUnitPrice(line))} × {line.quantity}
                      </div>
                      {line.discount && (
                        <div className="text-xs text-success mt-1">
                          -{money(lineDiscountAmount(line))} · {line.discount.type === "percentage" ? `${line.discount.value}%` : money(line.discount.value)}
                        </div>
                      )}
                    </div>
                    <button onClick={() => onRemoveLine(line.key)} aria-label={t("common.delete") + " " + catalogName(line.product, locale)} className="grid place-items-center min-h-11 min-w-11 p-1.5 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"><X className="h-4 w-4" /></button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="outline" className="h-11 w-11 rounded-lg" aria-label={(locale === "ar" ? "إنقاص الكمية " : "Decrease quantity ") + catalogName(line.product, locale)} onClick={() => onUpdateQuantity(line.key, -1)}><Minus className="h-3.5 w-3.5" /></Button>
                      <div className="min-w-8 text-center font-semibold num">{line.quantity}</div>
                      <Button size="icon" variant="outline" className="h-11 w-11 rounded-lg" aria-label={(locale === "ar" ? "زيادة الكمية " : "Increase quantity ") + catalogName(line.product, locale)} onClick={() => onUpdateQuantity(line.key, 1)}><Plus className="h-3.5 w-3.5" /></Button>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="ghost" className="h-11 w-11" aria-label={t("pos.discount") + " " + catalogName(line.product, locale)} title={t("pos.discount")} onClick={() => setDiscountTarget(line.key)}>
                        <Percent className="h-4 w-4" />
                      </Button>
                      <div className="money-pill">{money(lineNetTotal(line))}</div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Ticket-level discount — belongs to the items, scrolls with them */}
        {cart.length > 0 && (
          <div className="border-t p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-sm text-muted-foreground">{t("pos.discount")}</Label>
              <Button type="button" variant="outline" size="sm" onClick={() => setDiscountTarget("order")}>
                <Percent className="h-4 w-4" />
                {orderDiscount
                  ? (orderDiscount.type === "percentage" ? `${orderDiscount.value}%` : money(orderDiscount.value))
                  : t("pos.discount")}
              </Button>
            </div>
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{t("common.subtotal")}</span>
              <span className="num">{money(subtotal)}</span>
            </div>
          </div>
        )}
      </div>

      <DiscountDialog
        open={discountTarget !== null}
        title={discountTarget === "order" ? t("pos.discount") : (cart.find((line) => line.key === discountTarget)?.product.name ?? t("pos.discount"))}
        current={discountTarget === "order" ? orderDiscount : discountLine?.discount}
        maximumFixed={discountTarget === "order"
          ? cart.reduce((sum, line) => sum + lineNetTotal(line), 0)
          : (discountLine ? lineTotal(discountLine) : 0)}
        onClose={() => setDiscountTarget(null)}
        onApply={(next) => {
          if (discountTarget === "order") onOrderDiscountChange(next);
          else if (discountTarget) onLineDiscountChange(discountTarget, next);
          setDiscountTarget(null);
        }}
      />

      {/* === Pinned checkout dock — payment controls always visible === */}
      <div className="till-payment shrink-0 border-t bg-card/60 p-2 space-y-2 overflow-y-auto scroll-soft">
        {/* Segmented payment method — single tap to switch */}
        <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-muted/50">
          <SegBtn active={paymentMethod === "cash"} onClick={() => onPaymentMethodChange("cash")} icon={<Coins className="h-4 w-4" />} label={t("pos.cash")} />
          <SegBtn active={paymentMethod === "card"} onClick={() => onPaymentMethodChange("card")} icon={<CreditCard className="h-4 w-4" />} label={t("pos.card")} />
          <SegBtn active={paymentMethod === "debt"} onClick={() => onPaymentMethodChange("debt")} icon={<UserCheck className="h-4 w-4" />} label={t("pos.debt")} />
          <SegBtn active={paymentMethod === "store_credit"} onClick={() => onPaymentMethodChange("store_credit")} icon={<WalletCards className="h-4 w-4" />} label={t("pos.store_credit")} />
        </div>

        {/* Method-specific UI — same vertical slot, swaps content */}
        {paymentMethod === "cash" && remainingDue > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <AmountInput
                id="cash-received"
                value={cashText}
                onValueChange={onCashReceivedChange}
                placeholder={copy.cashReceived}
                aria-label={copy.cashReceived}
                wrapperClassName="flex-1"
                className="h-12 border-2 text-xl font-bold md:text-xl"
              />
              <NumericKeypad value={cashText} onChange={onCashReceivedChange} triggerClassName="h-12 w-12" />
            </div>
            <div className="till-notes">
              {tenderOptions.map((amount, index) => (
                <button
                  key={amount}
                  type="button"
                  className={`cash-chip flex-1 ${index === 0 ? "cash-chip-strong" : ""}`}
                  onClick={() => onCashReceivedChange(amount)}
                >
                  <span className="num">{index === 0 ? copy.exactAmount : money(amount)}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {paymentMethod === "card" && remainingDue > 0 && (
          <div className="rounded-xl border bg-info/10 p-3 flex items-start gap-3">
            <div className="h-9 w-9 rounded-lg bg-info/15 text-info flex items-center justify-center shrink-0">
              <CreditCard className="h-4 w-4" />
            </div>
            <div className="text-sm flex-1 min-w-0">
              <div className="font-semibold">{t("pos.card.terminalTitle")}</div>
              <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{t("pos.card.terminal")}</div>
            </div>
          </div>
        )}

        {(paymentMethod === "debt" || paymentMethod === "store_credit") && (
          <div className="space-y-2">
            <Select value={customerId} onValueChange={onCustomerChange}>
              <SelectTrigger className="h-11"><SelectValue placeholder={t("pos.selectCustomer")} /></SelectTrigger>
              <SelectContent>
                {customers.length === 0 ? (
                  <div className="px-2 py-3 text-sm text-muted-foreground text-center">{t("common.empty")}</div>
                ) : (
                  customers.map((customer) => (
                    <SelectItem key={customer.id} value={customer.id}>
                      {customer.name}{paymentMethod === "store_credit" ? ` · ${money(customer.storeCreditBalance)}` : ""}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
            {debtMissingCustomer && cart.length > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-accent/50 bg-accent-soft/50 p-2.5 text-xs text-accent-foreground">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-accent" />
                <span>{t("pos.debt.warning")}</span>
              </div>
            )}
            {paymentMethod === "store_credit" && customerId && (
              <div className={`rounded-lg border p-2.5 text-xs ${creditInsufficient ? "border-destructive/40 bg-destructive/10 text-destructive" : "bg-muted/40 text-muted-foreground"}`}>
                {t("pos.storeCredit.available")}: <strong className="num">{money(availableStoreCredit)}</strong>
              </div>
            )}
          </div>
        )}

        {/* Splits list — only when present */}
        {payments.length > 0 && (
          <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>{t("pos.split.payments")}</span>
              <span>{t("pos.split.paid")}: <span className="num">{money(paidSoFar)}</span></span>
            </div>
            <ul className="space-y-1">
              {payments.map((p, i) => (
                <li key={i} className="flex items-center justify-between gap-2 text-sm bg-card border rounded-lg px-2.5 py-1.5">
                  <div className="flex items-center gap-2">
                    {methodIcon(p.method)}
                    <span>{t(`pos.${p.method}` as "pos.cash")}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold num">{money(p.amount)}</span>
                    <button onClick={() => onRemoveSplitPayment(i)} className="text-muted-foreground hover:text-destructive grid place-items-center min-h-11 min-w-11" aria-label={t("pos.split.remove")}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* === Pinned action bar — single total + CTA + secondary row === */}
      <div className="till-actions shrink-0 border-t bg-card p-2 space-y-1">
        {/* One total line. Inline change/remaining when in cash mode. */}
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex flex-col">
            <span className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground font-semibold">
              {isPartial ? t("pos.split.remaining") : t("common.total")}
            </span>
            {paymentMethod === "cash" && cashReceived > 0 && remainingDue > 0 && (
              <span className={`text-[11px] num ${remaining > 0 ? "text-destructive" : "text-success"}`}>
                {remaining > 0
                  ? `${copy.remainingAmount}: ${money(remaining)}`
                  : `${copy.changeDue}: ${money(changeDue)}`}
              </span>
            )}
          </div>
          <div className="text-3xl font-extrabold num tracking-tight text-foreground">
            {money(isPartial ? remainingDue : total)}
          </div>
        </div>

        <button
          type="button"
          className="pos-action-primary"
          disabled={!canComplete || creditInsufficient || isCompleting}
          onClick={onComplete}
        >
          <span>{t("pos.complete")}</span>
        </button>

        <div className="grid grid-cols-3 gap-1.5">
          <button type="button" aria-label={t("pos.holdCart")} onClick={onHold} disabled={cart.length === 0} className="pos-action-secondary disabled:opacity-50 disabled:cursor-not-allowed">
            <Pause className="h-4 w-4" /> <span className="inline">{t("pos.holdCart")}</span>
          </button>
          <button
            type="button"
            aria-label={t("pos.split.add")}
            onClick={handleAddSplit}
            disabled={
              cart.length === 0 ||
              remainingDue <= 0 ||
              (paymentMethod === "cash" && cashReceived <= 0) ||
              (paymentMethod === "debt" && !customerId)
              || (paymentMethod === "store_credit" && (!customerId || availableStoreCredit <= 0))
            }
            className="pos-action-secondary disabled:opacity-50 disabled:cursor-not-allowed"
            title={t("pos.split.help")}
          >
            <Plus className="h-4 w-4" /> <span className="inline">{t("pos.split.add")}</span>
          </button>
          <button
            type="button"
            aria-label={t("pos.clearCart")} onClick={() => setVoidConfirmOpen(true)}
            disabled={cart.length === 0}
            className="pos-action-secondary text-destructive hover:bg-destructive/10 hover:border-destructive/40 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <XCircle className="h-4 w-4" /> <span className="inline">{locale === "ar" ? "تفريغ" : "Clear"}</span>
          </button>
        </div>
      </div>

      <AlertDialog open={voidConfirmOpen} onOpenChange={setVoidConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("pos.void.confirm")}</AlertDialogTitle>
            <AlertDialogDescription>{t("pos.void.confirmHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{locale === "ar" ? "العودة للفاتورة" : "Keep ticket"}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                onVoid();
                setVoidConfirmOpen(false);
              }}
            >
              {t("pos.clearCart")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}

function SegBtn({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center justify-center gap-1 min-h-11 rounded-lg text-sm font-semibold transition-colors ${
        active
          ? "bg-card text-foreground shadow-sm border border-primary/30"
          : "text-muted-foreground hover:text-foreground hover:bg-card/60"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
