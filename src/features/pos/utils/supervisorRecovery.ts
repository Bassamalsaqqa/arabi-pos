import { api } from "@/services/api";
import {
  acceptedKey, completed, deviceId, pendingCheckout, readDraft, saleId, ticketScope, type PendingCheckout,
} from "@/services/ticketStorage";
import { readMoney } from "@/utils/numbers";
import { canCompleteCart, cartTotal, cashChangeDue, cashRemaining, paymentTotal } from "./cart";
import { buildPosOrderInput } from "./checkout";

// The accepted journal stores the typed cash, not the derived change shown on the till.
// Rebuild only to compare. The original pending command is the only one we may send.
export function matchesAcceptedSale(scope: string, command: PendingCheckout, storeId: string, userId: string, registerId?: string) {
  const draft = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (!draft || draft.pendingRemoval !== undefined || completed(scope, saleId(scope, draft))
    || scope !== ticketScope(storeId, userId, registerId) || draft.cashSessionId !== command.cashSessionId
    || command.idempotencyKey !== deviceId() + "." + saleId(scope, draft)
    || draft.lines.some(line => line.product.storeId !== storeId)
    || JSON.stringify(pendingCheckout(scope)) !== JSON.stringify(command)) return false;

  const cashReceived = readMoney(draft.cashText) ?? 0;
  const due = cashRemaining(cartTotal(draft.lines, draft.orderDiscount), paymentTotal(draft.payments));
  const cart = { ...draft, cashReceived, changeDue: cashChangeDue(due, cashReceived),
    customerId: draft.customerId ?? draft.payments.find(part => part.customerId)?.customerId };
  if (!canCompleteCart(cart, true) || command.payments.some(part =>
    (part.method === "card" && part.terminalConfirmed !== true)
    || (part.method === "cash" && part.tenderedAmount == null))) return false;
  const { idempotencyKey, ...body } = buildPosOrderInput(cart, userId, command.cashSessionId, command.idempotencyKey);
  return JSON.stringify({ ...body, expectedRegisterId: registerId ?? null, idempotencyKey }) === JSON.stringify(command);
}

export async function saleSupervisors(command: PendingCheckout, storeId: string) {
  const [drawer, registers, staff] = await Promise.all([
    api.cashSessions.current(), api.staffAccess.listRegisters(), api.staffAccess.listPinUsers(),
  ]);
  if (drawer?.id !== command.cashSessionId || drawer.storeId !== storeId || drawer.status !== "open") return;
  if (registers.length ? !registers.some(r => r.active && r.storeId === storeId && r.id === command.expectedRegisterId)
    : command.expectedRegisterId !== null) return;
  return staff.filter(person => person.role === "manager" || person.role === "owner");
}
