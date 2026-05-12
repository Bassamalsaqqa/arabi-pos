import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CreditCard,
  Coins,
  Minus,
  Pause,
  Plus,
  Receipt as ReceiptIcon,
  RotateCcw,
  Trash2,
  UserCheck,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n/I18nProvider";
import type { Customer, PaymentMethod } from "@/types";
import { cashRemaining, cashTenderOptions, lineTotal, lineUnitPrice } from "../utils/cart";
import type { CartLine, PendingPayment } from "../types";
import { parseLocalizedNumber } from "@/utils/numbers";
import { NumericKeypad } from "./NumericKeypad";

interface CartPanelProps {
  cart: CartLine[];
  customers: Customer[];
  discount: number;
  subtotal: number;
  total: number;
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
  onClear: () => void;
  onHold: () => void;
  onOpenHeldCarts: () => void;
  onVoid: () => void;
  onUpdateQuantity: (key: string, delta: number) => void;
  onRemoveLine: (key: string) => void;
  onDiscountChange: (discount: number) => void;
  onCashReceivedChange: (cashReceived: number) => void;
  onPaymentMethodChange: (method: PaymentMethod) => void;
  onCustomerChange: (customerId: string) => void;
  onAddSplitPayment: (method: PaymentMethod, amount: number, opts?: { customerId?: string; tenderedAmount?: number; changeAmount?: number }) => void;
  onRemoveSplitPayment: (index: number) => void;
  onComplete: () => void;
}

export function CartPanel({
  cart,
  customers,
  discount,
  subtotal,
  total,
  cashReceived,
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
  onClear,
  onHold,
  onOpenHeldCarts,
  onVoid,
  onUpdateQuantity,
  onRemoveLine,
  onDiscountChange,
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

  const methodIcon = (m: PaymentMethod) =>
    m === "cash" ? <Coins className="h-3.5 w-3.5" /> : m === "card" ? <CreditCard className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />;

  const handleAddSplit = () => {
    if (paymentMethod === "debt" && !customerId) return;
    if (paymentMethod === "cash") {
      const amount = Math.min(remainingDue, Math.max(0, cashReceived));
      if (amount <= 0) return;
      onAddSplitPayment("cash", amount, { tenderedAmount: cashReceived, changeAmount: changeDue });
    } else {
      // For card/debt, add the full remaining as one split-payment slice.
      onAddSplitPayment(paymentMethod, remainingDue, paymentMethod === "debt" ? { customerId } : {});
    }
  };

  const [voidConfirmOpen, setVoidConfirmOpen] = useState(false);
  const debtMissingCustomer = paymentMethod === "debt" && !customerId;

  return (
    <aside className="col-span-12 lg:col-span-4 card-elevated flex flex-col min-h-0 overflow-hidden">
      {/* Header: cart title + quick actions (always visible) */}
      <div className="shrink-0 p-4 border-b flex items-center justify-between gap-2 flex-wrap">
        <div className="font-bold text-lg">{t("pos.cart")}</div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" asChild className="gap-1">
            <Link to="/orders"><ReceiptIcon className="h-4 w-4" /><span className="hidden sm:inline">{t("pos.viewOrders")}</span></Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={onOpenHeldCarts} className="gap-1">
            <RotateCcw className="h-4 w-4" /> {t("pos.resumeHeld")} {heldCount > 0 && <span className="num">({heldCount})</span>}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setVoidConfirmOpen(true)} disabled={cart.length === 0} className="text-destructive hover:text-destructive gap-1">
            <Trash2 className="h-4 w-4" /> <span className="hidden sm:inline">{t("pos.clearCart")}</span>
          </Button>
        </div>
      </div>

      {/* Scrollable middle: cart items + checkout configuration.
          The grand total + Complete button are pinned below and never scroll. */}
      <div className="flex-1 min-h-0 overflow-y-auto scroll-soft">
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
                      <div className="font-semibold text-sm truncate">{line.product.name}</div>
                      {line.modifiers.length > 0 && (
                        <div className="text-xs text-muted-foreground mt-0.5 truncate">
                          {line.modifiers.map((modifier) => modifier.name).join(" • ")}
                        </div>
                      )}
                      <div className="text-xs text-muted-foreground mt-1 num">
                        {money(lineUnitPrice(line))} × {line.quantity}
                      </div>
                    </div>
                    <button onClick={() => onRemoveLine(line.key)} aria-label={t("common.delete")} className="p-1.5 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"><X className="h-4 w-4" /></button>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="outline" className="h-9 w-9 rounded-lg" onClick={() => onUpdateQuantity(line.key, -1)}><Minus className="h-3.5 w-3.5" /></Button>
                      <div className="w-9 text-center font-semibold num">{line.quantity}</div>
                      <Button size="icon" variant="outline" className="h-9 w-9 rounded-lg" onClick={() => onUpdateQuantity(line.key, 1)}><Plus className="h-3.5 w-3.5" /></Button>
                    </div>
                    <div className="money-pill">{money(lineTotal(line))}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Checkout configuration (discount, payment method, cash UI, splits).
            Lives inside the scrollable region so the pinned action bar below
            stays visible at all times — even when the cash keypad expands. */}
        <div className="border-t p-4 space-y-3">
          <div className="grid grid-cols-2 gap-2 items-center">
            <Label htmlFor="discount" className="text-sm">{t("pos.discount")}</Label>
            <div className="flex items-center gap-2">
              <Input
                id="discount"
                type="text"
                inputMode="decimal"
                min={0}
                value={discount || ""}
                onChange={(event) => onDiscountChange(parseLocalizedNumber(event.target.value) || 0)}
                placeholder="0"
                className="h-10 text-end num flex-1"
              />
              <NumericKeypad value={discount} onChange={onDiscountChange} />
            </div>
          </div>

          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">{t("common.subtotal")}</span><span className="num">{money(subtotal)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">{t("common.discount")}</span><span className="num">- {money(discount || 0)}</span></div>
          </div>

          {/* Split payments list */}
          {payments.length > 0 && (
            <div className="rounded-xl border bg-muted/30 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                <span>{t("pos.split.payments")}</span>
                <span>{t("pos.split.paid")}: <span className="num">{money(paidSoFar)}</span></span>
              </div>
              <ul className="space-y-1.5">
                {payments.map((p, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 text-sm bg-card border rounded-lg px-2.5 py-1.5">
                    <div className="flex items-center gap-2">
                      {methodIcon(p.method)}
                      <span>{t(`pos.${p.method}` as "pos.cash")}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold num">{money(p.amount)}</span>
                      <button onClick={() => onRemoveSplitPayment(i)} className="text-muted-foreground hover:text-destructive p-0.5" aria-label={t("pos.split.remove")}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex justify-between text-sm font-semibold pt-1 border-t">
                <span>{t("pos.split.remaining")}</span>
                <span className={`num ${remainingDue > 0 ? "text-accent" : "text-success"}`}>{money(remainingDue)}</span>
              </div>
            </div>
          )}

          <div>
            <div className="section-label mb-2">{t("pos.payment")}</div>
            <div className="grid grid-cols-3 gap-2">
              <PayButton active={paymentMethod === "cash"} onClick={() => onPaymentMethodChange("cash")} icon={<Coins className="h-5 w-5" />} label={t("pos.cash")} />
              <PayButton active={paymentMethod === "card"} onClick={() => onPaymentMethodChange("card")} icon={<CreditCard className="h-5 w-5" />} label={t("pos.card")} />
              <PayButton active={paymentMethod === "debt"} onClick={() => onPaymentMethodChange("debt")} icon={<UserCheck className="h-5 w-5" />} label={t("pos.debt")} />
            </div>
            {paymentMethod === "debt" && (
              <div className="mt-3 space-y-2">
                <Select value={customerId} onValueChange={onCustomerChange}>
                  <SelectTrigger className="h-11"><SelectValue placeholder={t("pos.selectCustomer")} /></SelectTrigger>
                  <SelectContent>
                    {customers.length === 0 ? (
                      <div className="px-2 py-3 text-sm text-muted-foreground text-center">{t("common.empty")}</div>
                    ) : (
                      customers.map((customer) => (
                        <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>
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
              </div>
            )}
            {paymentMethod === "card" && remainingDue > 0 && (
              <div className="mt-3 rounded-xl border bg-info/10 p-3 flex items-start gap-3">
                <div className="h-10 w-10 rounded-lg bg-info/15 text-info flex items-center justify-center shrink-0">
                  <CreditCard className="h-5 w-5" />
                </div>
                <div className="text-sm flex-1 min-w-0">
                  <div className="font-semibold">{t("pos.card.terminalTitle")}</div>
                  <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{t("pos.card.terminal")}</div>
                </div>
              </div>
            )}
            {paymentMethod === "cash" && remainingDue > 0 && (
              <div className="mt-3 pos-receipt-card p-3 space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="cash-received" className="section-label">{copy.cashReceived}</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="cash-received"
                      type="text"
                      inputMode="decimal"
                      value={cashReceived || ""}
                      onChange={(event) => onCashReceivedChange(parseLocalizedNumber(event.target.value) || 0)}
                      placeholder="0"
                      className="h-14 text-end text-2xl font-bold num flex-1 border-2 focus-visible:border-primary"
                    />
                    <NumericKeypad
                      value={cashReceived}
                      onChange={onCashReceivedChange}
                      triggerClassName="h-14 w-14"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {tenderOptions.map((amount, index) => (
                    <button
                      key={amount}
                      type="button"
                      className={`cash-chip flex-1 sm:flex-none ${index === 0 ? "cash-chip-strong" : ""}`}
                      onClick={() => onCashReceivedChange(amount)}
                    >
                      <span className="num">{index === 0 ? copy.exactAmount : money(amount)}</span>
                    </button>
                  ))}
                </div>
                <div className="rounded-lg bg-card border p-3 text-sm space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{hasSplit ? t("pos.split.remaining") : t("common.total")}</span>
                    <span className="font-semibold num">{money(remainingDue)}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{copy.cashReceived}</span>
                    <span className="font-semibold num">{money(cashReceived || 0)}</span>
                  </div>
                  <div className={`flex justify-between gap-3 pt-2 mt-1 border-t text-base font-bold ${remaining > 0 ? "text-destructive" : "text-success"}`}>
                    <span>{remaining > 0 ? copy.remainingAmount : copy.changeDue}</span>
                    <span className="num">{money(remaining > 0 ? remaining : changeDue)}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Add split payment button — visible when cart has lines */}
            {cart.length > 0 && remainingDue > 0 && (
              <div className="mt-2 flex flex-col gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full gap-2"
                  onClick={handleAddSplit}
                  disabled={
                    (paymentMethod === "cash" && (cashReceived <= 0)) ||
                    (paymentMethod === "debt" && !customerId)
                  }
                >
                  <Plus className="h-4 w-4" /> {t("pos.split.add")}
                </Button>
                <p className="text-[11px] text-muted-foreground text-center">{t("pos.split.help")}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pinned action bar — total summary + Complete button + Hold/Void.
          Always visible regardless of viewport height or cart length. */}
      <div className="shrink-0 border-t bg-card p-4 space-y-2.5">
        <div className="pos-total-panel flex items-end justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-[0.12em] text-white/60 font-semibold">{t("common.total")}</div>
            <div className="text-[11px] text-white/50 mt-0.5">{cart.length} {t("pos.cart")}</div>
          </div>
          <div className="text-3xl font-extrabold num text-white tracking-tight">{money(total)}</div>
        </div>

        <button
          type="button"
          className="pos-action-primary"
          disabled={!canComplete || isCompleting}
          onClick={onComplete}
        >
          <span>{t("pos.complete")}</span>
          <span className="opacity-60">•</span>
          <span className="num">{money(isPartial ? remainingDue : total)}</span>
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onHold} disabled={cart.length === 0} className="pos-action-secondary disabled:opacity-50 disabled:cursor-not-allowed">
            <Pause className="h-4 w-4" /> {t("pos.holdCart")}
          </button>
          <button
            type="button"
            onClick={() => setVoidConfirmOpen(true)}
            disabled={cart.length === 0}
            className="pos-action-secondary text-destructive hover:bg-destructive/10 hover:border-destructive/40 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <XCircle className="h-4 w-4" /> {t("pos.voidCart")}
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
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                onVoid();
                setVoidConfirmOpen(false);
              }}
            >
              {t("pos.voidCart")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}

function PayButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`pay-tile text-xs font-semibold ${active ? "pay-tile-active" : ""}`}
    >
      <span className={`h-7 w-7 rounded-lg flex items-center justify-center ${active ? "bg-primary/15" : "bg-muted text-muted-foreground"}`}>
        {icon}
      </span>
      <span>{label}</span>
    </button>
  );
}
