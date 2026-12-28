import { hashKey } from "@tanstack/react-query";
import { api } from "@/services/api";
import {
  acceptedKey, acceptedSaleKey, completed, pendingCheckout, readDraft, saleId, ticketScope, withRecordedLineTotals, type PendingCheckout,
} from "@/services/ticketStorage";
import { readMoney } from "@/utils/numbers";
import { canCompleteCart, cartTotal, cashChangeDue, cashRemaining, paymentTotal } from "./cart";
import { buildPosOrderInput } from "./checkout";

// The accepted journal stores the typed cash, not the derived change shown on the till.
// Rebuild only to compare. The original pending command is the only one we may send.
export function verifiedSaleItems(scope: string, command: PendingCheckout, storeId: string, userId: string, registerId?: string) {
  const draft = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (!draft || draft.pendingRemoval !== undefined || completed(scope, saleId(scope, draft))
    || scope !== ticketScope(storeId, userId, registerId) || draft.cashSessionId !== command.cashSessionId
    || command.idempotencyKey !== acceptedSaleKey(scope, draft)
    || draft.lines.some(line => line.product.storeId !== storeId)
    || JSON.stringify(pendingCheckout(scope)) !== JSON.stringify(command)) return;

  const cashReceived = readMoney(draft.cashText) ?? 0;
  const due = cashRemaining(cartTotal(draft.lines, draft.orderDiscount), paymentTotal(draft.payments));
  const cart = { ...draft, cashReceived, changeDue: cashChangeDue(due, cashReceived),
    customerId: draft.customerId ?? draft.payments.find(part => part.customerId)?.customerId };
  if (!canCompleteCart(cart, true) || command.payments.some(part =>
    (part.method === "card" && part.terminalConfirmed !== true)
    || (part.method === "cash" && part.tenderedAmount == null))) return;
  const expected = buildPosOrderInput(cart, userId, command.cashSessionId, command.idempotencyKey);
  const items = withRecordedLineTotals(command.items, expected.items);
  // Compare every field, including ordered items and tenders, independently
  // of object property order. Only the displayed amounts use the rebuilt rows.
  if (hashKey([{ ...expected, expectedRegisterId: registerId ?? null }]) === hashKey([{ ...command, items }])) {
    return expected.items;
  }
}

export async function saleSupervisors(command: PendingCheckout, storeId: string, current: () => boolean) {
  if (!current()) return;
  const [drawer, registers, staff] = await Promise.all([
    api.cashSessions.current(), api.staffAccess.listRegisters(), api.staffAccess.listPinUsers(),
  ]);
  if (!current() || drawer?.id !== command.cashSessionId || drawer.storeId !== storeId || drawer.status !== "open") return;
  if (registers.length ? !registers.some(r => r.active && r.storeId === storeId && r.id === command.expectedRegisterId)
    : command.expectedRegisterId !== null) return;
  return staff.filter(person => person.role === "manager" || person.role === "owner");
}
