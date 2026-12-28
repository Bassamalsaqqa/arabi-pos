import type { Customer, DiscountInput, OrderItemModifier, PaymentMethod, Product } from "@/types";
import { fitsUnit, measuredUnit, readMoney } from "@/utils/numbers";
import type { CartLine, PosCartSnapshot } from "../types";

export function makeCartLineKey(productId: string, modifiers: OrderItemModifier[] = []) {
  return `${productId}::${modifiers.map((modifier) => modifier.optionId).sort().join(",")}`;
}

// Round prices to cents, quantities and rates to thousandths.
export function cents(amount: number) {
  return Math.round(amount * 100);
}

// Display only. Retry identity includes the original text, and zero is an unpaid draft.
export function lockedCashDisplay(text: string) {
  const amount = readMoney(text);
  return amount ? amount.toFixed(2) : text;
}

export function lineUnitPrice(line: CartLine) {
  return line.modifiers.reduce((sum, m) => sum + cents(m.priceDelta), cents(line.product.price)) / 100;
}

export function lineTotal(line: CartLine) {
  return extendedPrice(lineUnitPrice(line), line.quantity);
}

export function extendedPrice(price: number, quantity: number) {
  const gross = cents(price) * Math.round(quantity * 1000);
  if (!Number.isSafeInteger(gross) || gross < 0) return NaN;
  return Math.round(gross / 1000) / 100;
}

export function discountAmount(base: number, discount?: DiscountInput) {
  if (!discount || discount.value <= 0) return 0;
  if (!Number.isFinite(base) || !Number.isFinite(discount.value)) return NaN;
  const value = cents(discount.value);
  const amount = discount.type === "percentage"
    ? Number((BigInt(cents(base)) * BigInt(value) + 5000n) / 10000n)
    : value;
  return Math.min(amount, Math.max(0, cents(base))) / 100;
}

export function lineDiscountAmount(line: CartLine) {
  return discountAmount(lineTotal(line), line.discount);
}

export function lineNetTotal(line: CartLine) {
  const gross = lineTotal(line);
  return Math.max(0, cents(gross) - cents(discountAmount(gross, line.discount))) / 100;
}

export function cartSubtotal(lines: CartLine[]) {
  return lines.reduce((sum, line) => sum + cents(lineTotal(line)), 0) / 100;
}

export function cartDiscount(lines: CartLine[], orderDiscount?: DiscountInput) {
  return (cents(cartSubtotal(lines)) - cents(cartTotal(lines, orderDiscount))) / 100;
}

export function cartTotal(lines: CartLine[], orderDiscount?: DiscountInput) {
  const base = lines.reduce((sum, line) => sum + cents(lineNetTotal(line)), 0);
  return (base - cents(discountAmount(base / 100, orderDiscount))) / 100;
}

export function cashChangeDue(total: number, received: number) {
  return Math.max(0, cents(Math.max(0, received || 0)) - cents(Math.max(0, total || 0))) / 100;
}

export function cashRemaining(total: number, received: number) {
  return cashChangeDue(received, total);
}

export function paymentTotal(payments: PosCartSnapshot["payments"]) {
  return payments.reduce((sum, p) => sum + cents(p.amount), 0) / 100;
}

/**
 * Quick-tender presets for the cash drawer.
 * First entry is always the exact amount due. Remaining entries are
 * common ILS notes (10/20/50/100/200) that cover the balance.
 * Notes that don't cover the total are filtered out so the cashier
 * can't accidentally short-tender by tapping a small note.
 */
export function cashTenderOptions(total: number): number[] {
  const safeTotal = Math.max(0, total || 0);
  if (safeTotal === 0) return [];
  const NOTES = [10, 20, 50, 100, 200];
  const usable = NOTES.filter((note) => note >= safeTotal);
  // De-dup in case the exact total equals a note value.
  return Array.from(new Set<number>([safeTotal, ...usable]));
}

// Matches TicketInput's items rule. Only an append consumes a row.
export const MAX_TICKET_LINES = 200;

export function tryAddProductLine(lines: CartLine[], product: Product, modifiers: OrderItemModifier[] = [], quantity = 1, scannedCode?: string, choseProduct = false) {
  // A line discount covers only that row. Keep held and corrected rows with
  // independent keys out of the scan group, even when their options match.
  const group = makeCartLineKey(product.id, modifiers);
  const existing = lines.find(line => !line.discount && line.product.id === product.id &&
    (line.key === group || (line.key.startsWith(group + "::") && makeCartLineKey(line.product.id, line.modifiers) === group)));

  if (!existing && lines.length >= MAX_TICKET_LINES) return { lines, added: undefined };

  const field = choseProduct ? "chosenCodes" : "scannedCodes";
  const scans = scannedCode ? { [field]: Array.from(new Set([...(existing?.[field] ?? []), scannedCode.toLowerCase()])) } : {};
  if (existing) {
    const added = { ...existing, ...scans, quantity: (Math.round(existing.quantity * 1000) + Math.round(quantity * 1000)) / 1000 };
    return { lines: lines.map(line => line === existing ? added : line), added };
  }

  const keys = new Set(lines.map(line => line.key));
  let key = group;
  for (let i = 1; keys.has(key); i++) key = group + "::" + i;
  const added: CartLine = { key, product, quantity, modifiers, ...scans };
  return { lines: [...lines, added], added };
}

export function addProductLine(...args: Parameters<typeof tryAddProductLine>) {
  return tryAddProductLine(...args).lines;
}

export function updateLineQuantity(lines: CartLine[], key: string, delta: number) {
  return lines
    .map((line) => (line.key === key && !measuredUnit(line.product.unit) ? { ...line, quantity: line.quantity + delta } : line))
    .filter((line) => line.quantity > 0);
}

export function removeCartLine(lines: CartLine[], key: string) {
  return lines.filter((line) => line.key !== key);
}

export function hasDebtCustomerRequirement(paymentMethod: PaymentMethod, customerId?: string) {
  return (paymentMethod === "debt" || paymentMethod === "store_credit") && !customerId;
}

type CheckoutPolicy = {
  enabled: PaymentMethod[];
  availableCredit?: number;
  debtCapacity?: number;
  cardConfirmed?: boolean;
};

export function accountLimits(customer?: Customer | null) {
  return {
    availableCredit: customer?.storeCreditBalance ?? 0,
    debtCapacity: !customer ? 0 : customer.creditLimit == null ? Number.MAX_SAFE_INTEGER / 100
      : Math.max(0, cents(customer.creditLimit) - cents(customer.totalDebt)) / 100,
  };
}

export function accountIssue(payments: PosCartSnapshot["payments"], customerId?: string,
  policy?: Pick<CheckoutPolicy, "availableCredit" | "debtCapacity">) {
  let credit = 0;
  let debt = 0;
  let account = customerId;
  for (const payment of payments) {
    if (hasDebtCustomerRequirement(payment.method, payment.customerId ?? customerId)) return "customer";
    if (payment.customerId) {
      if (account && payment.customerId !== account) return "customer";
      account = payment.customerId;
    }
    if (payment.method === "store_credit") credit += cents(payment.amount);
    if (payment.method === "debt") debt += cents(payment.amount);
  }
  if (policy && credit > cents(policy.availableCredit ?? 0)) return "store_credit";
  if (policy && debt > cents(policy.debtCapacity ?? 0)) return "debt";
}

function validAmount(amount: number) {
  return Number.isFinite(amount) && amount >= 0 && amount <= 9999999999.99 && cents(amount) / 100 === amount;
}

// The preview caps discounts. Validate the actual saved input before taking any tender.
export function invalidDiscount(lines: CartLine[], orderDiscount?: DiscountInput) {
  const valid = (base: number, discount: DiscountInput) => validAmount(discount.value)
    && discount.value > 0 && discount.value < 1e9 && discount.value <= (discount.type === "percentage" ? 100 : base)
    && (discount.reasonCode !== "other" || !!discount.reasonNote?.trim());
  for (const line of lines) {
    if (line.discount && !valid(lineTotal(line), line.discount)) return { line, discount: line.discount };
  }
  if (orderDiscount && !valid(cartTotal(lines), orderDiscount)) return { line: undefined, discount: orderDiscount };
}

export function canCompleteCart(snapshot: PosCartSnapshot, hasOpenSession: boolean, policy?: CheckoutPolicy) {
  const { lines, payments, customerId, cashReceived, paymentMethod } = snapshot;
  if (!hasOpenSession || !lines.length || lines.length > MAX_TICKET_LINES || payments.length > 10) return false;
  if (lines.some(({ quantity, product }) => quantity <= 0 || quantity >= 1e9 ||
    !fitsUnit(quantity, product.unit) || !validAmount(product.price) ||
    product.active === false || product.soldOut)) return false;
  if (invalidDiscount(lines, snapshot.orderDiscount)) return false;
  const total = cartTotal(lines, snapshot.orderDiscount);
  if (!validAmount(total) || !total) return false;
  const paid = paymentTotal(payments);
  if (paid > total) return false;
  const remainder = cashRemaining(total, paid);
  const tenders = [...payments];
  if (remainder > 0) {
    if (payments.length >= 10 || (paymentMethod === "cash" && (!validAmount(cashReceived) || cashReceived < remainder))) return false;
    if (paymentMethod === "card" && policy && !policy.cardConfirmed) return false;
    tenders.push({ method: paymentMethod, amount: remainder, customerId, terminalConfirmed: policy?.cardConfirmed });
  }
  if (accountIssue(tenders, customerId, policy)) return false;
  for (const tender of tenders) {
    if (policy && !policy.enabled.includes(tender.method)) return false;
    if (policy && tender.method === "card" && !tender.terminalConfirmed) return false;
    if (tender.method === "cash" && tender.tenderedAmount != null
      && (!validAmount(tender.tenderedAmount) || !validAmount(tender.changeAmount ?? 0)
        || cents(tender.tenderedAmount) - cents(tender.amount) !== cents(tender.changeAmount ?? 0))) return false;
    if (!validAmount(tender.amount) || !tender.amount) return false;
  }
  return paymentTotal(tenders) === total;
}
