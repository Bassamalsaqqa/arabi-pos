import { hashKey } from "@tanstack/react-query";
import { runtimeConfig } from "@/config/env";
import type { CreateHeldOrderInput } from "@/services/api/heldOrders";
import type { CreateOrderInput } from "@/services/api/orders";
import type { DiscountInput } from "@/types";
import { cartTotal, cashChangeDue, cashRemaining, paymentTotal } from "@/features/pos/utils/cart";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { readMoney } from "@/utils/numbers";
import type { CartLine, PendingPayment, PosCartSnapshot } from "@/features/pos/types";
import { createClientId } from "@/utils/runtime";

export type PendingCheckout = Omit<CreateOrderInput, "approvalToken" | "idempotencyKey"> & { idempotencyKey: string };
export interface TicketDraft extends PosCartSnapshot {
  cashText: string;
  /** Physical keys awaiting scanner classification. Never an accepted amount. */
  unconfirmedCashText?: string;
  /** Only an uninterrupted numpad edit of fresh cash can offer both amounts. */
  cashChoice?: true;
  /** Older accepted drafts have only the device ID stored by the browser. */
  acceptedDeviceId?: string;
  /** Last positive entry while the edited value is unusable. Never a payout amount. */
  priorCashText?: string;
  commandId: string;
  previousCommandId?: string;
  pendingRemoval?: number;
  cashSessionId?: string;
}

export const branchTickets = (storeId: string) => ["pos.v2", runtimeConfig.apiMode, storeId, ""].join(".");

export const ticketScope = (storeId: string, userId: string, registerId?: string) =>
  branchTickets(storeId) + [userId, registerId || "counter"].join(".");
export const pendingKey = (scope: string) => scope + ".pending";
// A cash return follows its command even when a register is assigned during recovery.
export const cashReturnKey = (cashierScope: string, commandId: string) => cashierScope + ".cash-return." + commandId;
export const holdKey = (scope: string) => scope + ".hold";
export const draftKey = (scope: string) => scope + ".draft";
export const assignmentKey = (scope: string) => scope + ".assign";
export const reviewKey = (scope: string) => scope + ".review";
export const movementKey = (scope: string) => scope + ".drawer.movement";
export const terminalKey = (scope: string) => scope + ".taking";
export const tenderTab = createClientId();
export const savedTenderKey = (scope: string) => Object.keys(localStorage).find(key => key.startsWith(scope + ".") && key.endsWith(".tender"));

export function otherTerminal(scope: string) {
  const owner = localStorage.getItem(terminalKey(scope));
  return !!owner && owner !== tenderTab;
}

function readHold(scope: string) {
  const raw = localStorage.getItem(holdKey(scope));
  if (!raw) return null;
  const { ticketId, ...input }: CreateHeldOrderInput & { ticketId?: string } = JSON.parse(raw);
  if (!input.idempotencyKey || !input.items?.length || !input.paymentMethod || input.approvalToken
    || (ticketId !== undefined && (typeof ticketId !== "string" || !ticketId))) throw new Error("Invalid pending hold");
  return { input, ticketId };
}

export function pendingHold(scope: string): CreateHeldOrderInput | null {
  // The basket ID belongs to this device, never to the server's retry payload.
  return readHold(scope)?.input ?? null;
}

export function acceptedCommand(scope: string) {
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (accepted) {
    // Current tickets carry the device directly. Cash admission reads the live
    // marker separately so a transient marker failure retains its exact retry.
    if (accepted.acceptedDeviceId === undefined) requireAcceptedDevice(scope, accepted);
    else requireDevice(accepted);
  }
  return accepted?.commandId;
}

// Unpaid drafts stay in their tab. Recorded tenders must survive the tab closing.
export const acceptedKey = (scope: string) => scope + ".accepted";
// Only direct store/cashier/register journals count. Nested keys can also end in ".accepted".
export const isTicketJournal = (key: string) =>
  /^pos\.v2\.(?:remote|mock)\.[^.]+\.[^.]+\.[^.]+\.(?:accepted|pending|hold|review)$/.test(key);
export const completionKey = (scope: string) => scope + ".completed";

// Commands change on every edit. A duplicate inherits the basket ID in its
// session, while this shared key exists only for the lifetime of the basket.
export const openTicketKey = (scope: string, id: string) => scope + ".open." + id;
export function ticketClosed(scope: string, id?: string) {
  if (!id) return false;
  const state = localStorage.getItem(openTicketKey(scope, id));
  // Copies made before the upgrade have no open key. Remember their retirement
  // explicitly so that a late copy cannot recreate it.
  if (state?.startsWith("closed.")) return true;
  return id.startsWith("legacy.") ? state === "closed" : state !== "open" && !state?.startsWith("retry.");
}

type Basket = Pick<TicketDraft, "ticketId" | "commandId" | "previousCommandId">;
export const ticketIdentity = (draft: Basket) => draft.ticketId ?? "legacy." + draft.commandId;

// An old accepted payment can still name the unpaid command a duplicate
// inherited. Retire that copy before replacing the evidence of this edit.
// Its successor keeps the original checkout key for retries.
function predecessor(draft: Basket) {
  if (!draft.ticketId && draft.previousCommandId && draft.previousCommandId !== draft.commandId) {
    return "legacy." + draft.previousCommandId;
  }
}

function retirePredecessor(scope: string, draft: Basket) {
  const id = predecessor(draft);
  if (id) localStorage.setItem(openTicketKey(scope, id), "closed");
}

export function closeTicket(scope: string, draft: Basket | null) {
  if (!draft) return;
  retirePredecessor(scope, draft);
  const id = ticketIdentity(draft);
  const key = openTicketKey(scope, id);
  if (id.startsWith("legacy.")) localStorage.setItem(key, "closed");
  else localStorage.removeItem(key);
}

// Block old copies first. A replacement key must stay readable until the
// accepted journal is gone, even if the tab closes after any storage write.
export function closeAcceptedTicket(scope: string, draft: TicketDraft, lock: string | null = null) {
  if (localStorage.getItem(reviewKey(scope)) !== lock) throw new CashReviewConflict();
  requireAcceptedDevice(scope, draft);
  const key = openTicketKey(scope, ticketIdentity(draft));
  const state = localStorage.getItem(key);
  if (state?.startsWith("retry.")) {
    retirePredecessor(scope, draft);
    localStorage.setItem(key, "closed." + state);
  } else if (!state?.startsWith("closed.retry.")) {
    closeTicket(scope, draft);
  }
  if (localStorage.getItem(reviewKey(scope)) !== lock || (lock !== null && reviewedCash(scope)?.lock !== lock)) {
    throw new CashReviewConflict();
  }
  localStorage.removeItem(acceptedKey(scope));
  if (state?.startsWith("retry.") || state?.startsWith("closed.retry.")) closeTicket(scope, draft);
}

// Pending sales from older clients retain their original command-based key.
export function saleId(scope: string, draft: TicketDraft) {
  const ticket = ticketIdentity(draft);
  const state = localStorage.getItem(openTicketKey(scope, ticket))?.replace(/^closed\./, "");
  if (!state?.startsWith("retry.")) return ticket.replace(/^legacy\./, "");
  const match = /^retry\.([a-zA-Z0-9-]+)\.(.+)$/.exec(state);
  if (!match) throw new Error("Invalid checkout identity");
  const [, next, previous] = match;
  // A crash between recording the replacement and clearing pending still needs
  // the original key to recover the server's decision.
  const raw = localStorage.getItem(pendingKey(scope));
  return raw && JSON.parse(raw)?.idempotencyKey === localStorage.getItem(deviceKey) + "." + previous ? previous : next;
}

// Only a server-retired retry changes the sale key. Keep the basket and every
// recorded payment intact, including for a duplicate that missed storage events.
export function retireCheckout(scope: string, command: PendingCheckout) {
  const draft = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (!draft || JSON.stringify(pendingCheckout(scope)) !== JSON.stringify(command)
    || ticketClosed(scope, ticketIdentity(draft))) throw new Error("Payment changed");
  const key = openTicketKey(scope, ticketIdentity(draft));
  const state = "retry." + createClientId() + "." + saleId(scope, draft);
  localStorage.setItem(key, state);
  if (localStorage.getItem(key) !== state || JSON.stringify(pendingCheckout(scope)) !== JSON.stringify(command)) {
    throw new Error("Checkout identity not saved");
  }
  localStorage.removeItem(pendingKey(scope));
}

export function sameTicket(own: TicketDraft, accepted: TicketDraft | null) {
  return !!accepted && (own.commandId === accepted.commandId || ticketIdentity(own) === ticketIdentity(accepted)
    || ticketIdentity(own) === predecessor(accepted));
}

export function hasTender(draft: TicketDraft) {
  return !!(draft.payments.length || draft.terminal?.terminalConfirmed || draft.priorCashText || (readMoney(draft.unconfirmedCashText ?? draft.cashText) ?? 0) > 0);
}

const returnKey = (scope: string, commandId: string) =>
  cashReturnKey(scope.slice(0, scope.lastIndexOf(".") + 1) + "counter", commandId);

export function cashReturnMarker(scope: string, commandId: string) {
  return localStorage.getItem(returnKey(scope, commandId));
}

export function needsTenderJournal(scope: string, draft: TicketDraft) {
  if (hasTender(draft)) return true;
  // Older tills could offer a return even for blank or invalid input. Keep its journal protected
  // across register changes until the cashier explicitly checks the cash.
  return cashReturnMarker(scope, draft.commandId) !== null;
}

// A duplicate tab inherits the original sessionStorage. Remember every held command
// independently of the most recent receipt, even if the duplicate is away from Sell.
const recoveredHold = (scope: string, id: string) => scope + ".held." + id;
export function completed(scope: string, commandId: string) {
  return localStorage.getItem(completionKey(scope))?.endsWith("." + commandId)
    || localStorage.getItem(recoveredHold(scope, commandId)) !== null;
}

export function finishHold(scope: string, commandId: string) {
  const own = readDraft(sessionStorage.getItem(draftKey(scope)));
  const hold = readHold(scope);
  let ticketId: string | undefined;
  if (hold?.input.idempotencyKey === commandId) {
    ticketId = hold.ticketId;
    if (ticketId) closeTicket(scope, { commandId, ticketId });
    localStorage.setItem(recoveredHold(scope, commandId), "1");
    localStorage.setItem(completionKey(scope), "hold." + commandId);
    localStorage.removeItem(holdKey(scope));
  }
  const owns = own && (ticketId ? ticketIdentity(own) === ticketId : own.commandId === commandId);
  if (owns && completed(scope, commandId)) {
    if (!ticketId) closeTicket(scope, own);
    sessionStorage.removeItem(draftKey(scope));
  }
  return ticketId;
}

const deviceKey = "pos.v2.device";

function requireDevice(draft: TicketDraft) {
  const device = localStorage.getItem(deviceKey);
  if (!device?.trim() || (draft.acceptedDeviceId !== undefined && draft.acceptedDeviceId !== device)) {
    throw new Error("Payment device changed");
  }
  return device;
}

// A legacy accepted ticket may have its only device binding in a cash-return
// marker. Register assignment preserves that marker under the cashier scope.
function requireAcceptedDevice(scope: string, draft: TicketDraft) {
  const device = requireDevice(draft);
  if (draft.acceptedDeviceId === undefined) {
    const suffix = "." + saleId(scope, draft);
    const key = device + suffix;
    const review = localStorage.getItem(reviewKey(scope));
    const completion = localStorage.getItem(completionKey(scope));
    const pending = localStorage.getItem(pendingKey(scope));
    if ((review !== null && readCashReview(review).key !== key) || (completion?.endsWith(suffix) && completion !== key)
      || (pending !== null && JSON.parse(pending)?.idempotencyKey !== key)) throw new Error("Payment device changed");
  }
  const marker = cashReturnMarker(scope, draft.commandId);
  if (marker !== null) {
    const record: unknown = JSON.parse(marker);
    if (!Array.isArray(record) || record[0] !== device || record[1] !== draft.cashText
      || (record.length !== 2 && (record.length !== 3 || typeof record[2] !== "string" || !record[2].trim()))) {
      throw new Error("Cash return identity changed");
    }
  }
  return device;
}

export function acceptedSaleKey(scope: string, draft: TicketDraft) {
  return requireAcceptedDevice(scope, draft) + "." + saleId(scope, draft);
}

// A replacement can move a journal behind the cursor without changing length.
// Compare names only, independently of Storage.key() order and without opening payments.
export function deviceStorageKeys() {
  const count = localStorage.length;
  const names = Object.keys(localStorage);
  const remaining = new Set(names);
  for (let i = 0; i < count; i++) {
    const key = localStorage.key(i);
    if (key === null || !remaining.delete(key)) throw new Error("Payment device unavailable");
  }
  const after = Object.keys(localStorage);
  if (names.length !== count || localStorage.length !== count || after.length !== count
    || names.some((name, i) => name !== after[i])) throw new Error("Payment device unavailable");
  return names;
}

export function deviceId() {
  const existing = localStorage.getItem(deviceKey);
  if (existing?.trim()) return existing;
  // This key is shared across registers and stores. Even a new basket or an
  // automatic cash-return check could rebind an older tender. Check names only.
  for (const key of deviceStorageKeys()) {
    if ((key.endsWith(".accepted") || key.endsWith(".review")) && isTicketJournal(key)) throw new Error("Payment device unavailable");
  }
  if (existing !== localStorage.getItem(deviceKey)) throw new Error("Payment device changed");
  const id = createClientId();
  localStorage.setItem(deviceKey, id);
  return id;
}

// Checking existing cash evidence must never assign a new device identity.
export function matchesDevice(id: unknown) {
  return typeof id === "string" && !!id && localStorage.getItem(deviceKey) === id;
}

const optionalText = (value: unknown) => value == null || typeof value === "string";
const validAmount = (value: unknown) => typeof value === "number" && Number.isSafeInteger(Math.round(value * 100));

function validDiscount(discount?: DiscountInput) {
  return discount == null || ((discount.type === "fixed" || discount.type === "percentage")
    && validAmount(discount.value) && typeof discount.reasonCode === "string" && optionalText(discount.reasonNote));
}

const textList = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === "string");
const validPaymentMethod = (value: string) => ["cash", "card", "debt", "store_credit"].includes(value);

function validModifiers(modifiers: CartLine["modifiers"]) {
  return Array.isArray(modifiers) && modifiers.every(option =>
    typeof option?.name === "string" && optionalText(option.nameAr) && validAmount(option.priceDelta)
    && typeof option.groupId === "string" && typeof option.optionId === "string");
}

function validPayment(part: PendingPayment) {
  return validAmount(part?.amount) && validPaymentMethod(part.method) && optionalText(part.customerId)
    && optionalText(part.terminalReference) && (part.terminalConfirmed == null || typeof part.terminalConfirmed === "boolean")
    && (part.tenderedAmount == null || validAmount(part.tenderedAmount))
    && (part.changeAmount == null || validAmount(part.changeAmount));
}

function validDraftLine(line: CartLine) {
  const product = line?.product;
  return typeof line?.key === "string" && Number.isFinite(line.quantity) && line.quantity > 0
    && typeof product?.id === "string" && typeof product.storeId === "string" && typeof product.categoryId === "string"
    && typeof product.name === "string" && optionalText(product.nameAr) && optionalText(product.sku) && optionalText(product.barcode)
    && validAmount(product.price) && typeof product.active === "boolean" && textList(product.modifierGroupIds)
    && (product.unit == null || ["piece", "box", "kg", "liter"].includes(product.unit))
    && (line.scannedCodes == null || textList(line.scannedCodes)) && (line.chosenCodes == null || textList(line.chosenCodes))
    && validModifiers(line.modifiers) && validDiscount(line.discount);
}

export function validCashChoice(previous?: string, candidate?: string) {
  return !!previous && !!candidate && /^[1-9]\d*$/.test(previous) && candidate.startsWith(previous)
    && /^0{2,}$/.test(candidate.slice(previous.length)) && readMoney(candidate) !== null;
}

export function readDraft(raw: string | null): TicketDraft | null {
  if (raw === null) return null;
  const draft: TicketDraft = JSON.parse(raw);
  if (typeof draft?.commandId !== "string" || !draft.commandId || typeof draft.cashText !== "string"
    || (draft.unconfirmedCashText !== undefined && (typeof draft.unconfirmedCashText !== "string" || draft.cashText !== ""))
    || (draft.cashChoice !== undefined && (draft.cashChoice !== true || draft.cashReceived !== 0 || draft.changeDue !== 0
      || !validCashChoice(draft.priorCashText, draft.unconfirmedCashText)))
    || (draft.acceptedDeviceId !== undefined && (typeof draft.acceptedDeviceId !== "string" || !draft.acceptedDeviceId))
    || (draft.priorCashText !== undefined && (typeof draft.priorCashText !== "string"
      || !readMoney(draft.priorCashText) || readMoney(draft.cashText)))
    || (draft.ticketId !== undefined && (typeof draft.ticketId !== "string" || !draft.ticketId))
    || ![draft.previousCommandId, draft.cashSessionId, draft.customerId, draft.note, draft.heldOrderId,
      draft.heldClaimKey, draft.heldClaimId, draft.heldLabel].every(optionalText)
    || !Array.isArray(draft.lines) || !draft.lines.length || !draft.lines.every(validDraftLine) || !validDiscount(draft.orderDiscount)
    || !validPaymentMethod(draft.paymentMethod) || !validAmount(draft.cashReceived) || !validAmount(draft.changeDue)
    || !Array.isArray(draft.payments) || !draft.payments.every(validPayment)
    || (draft.pendingRemoval !== undefined && (!Number.isInteger(draft.pendingRemoval) || !draft.payments[draft.pendingRemoval]))
    || (draft.terminal != null && (typeof draft.terminal.terminalConfirmed !== "boolean" || typeof draft.terminal.terminalReference !== "string"))) {
    throw new Error("Invalid saved draft");
  }
  return draft;
}

// The exact accepted replacement supersedes the old session copy even if
// browser storage refuses cleanup. Never assume another tab's write is ours.
function removeSessionCopy(scope: string, replacement?: string) {
  try { sessionStorage.removeItem(draftKey(scope)); }
  catch (error) {
    if (!replacement || localStorage.getItem(acceptedKey(scope)) !== replacement) throw error;
  }
}

export function loadDraft(scope: string) {
  const own = readDraft(sessionStorage.getItem(draftKey(scope)));
  const raw = localStorage.getItem(acceptedKey(scope));
  const accepted = readDraft(raw);
  if (own) {
    own.ticketId = ticketIdentity(own);
    const replaced = sameTicket(own, accepted);
    if (!replaced && !ticketClosed(scope, own.ticketId) && !completed(scope, own.commandId)) return own;
    removeSessionCopy(scope, replaced && raw ? raw : undefined);
  }
  return accepted && !completed(scope, saleId(scope, accepted)) ? accepted : null;
}

// A terminal checkpoint keeps the command ID. An edit may append to the
// recorded payments, but only a confirmed reversal can remove a specific part.
function retainsPayments(accepted: TicketDraft, draft: TicketDraft, previousAccepted?: string) {
  const recorded = accepted.payments;
  if (hashKey(draft.payments.slice(0, recorded.length)) === hashKey(recorded)) return true;
  return accepted.pendingRemoval !== undefined && previousAccepted === accepted.commandId
    && draft.previousCommandId === accepted.commandId && draft.pendingRemoval === undefined
    && hashKey(draft.payments) === hashKey(recorded.filter((_, index) => index !== accepted.pendingRemoval));
}

function journalLines(draft: TicketDraft) {
  return draft.lines.map(({ product, ...line }) => ({
    ...line, product: {
      id: product.id, storeId: product.storeId, categoryId: product.categoryId,
      name: product.name, nameAr: product.nameAr, sku: product.sku, barcode: product.barcode, active: product.active, unit: product.unit,
      price: product.price, modifierGroupIds: product.modifierGroupIds,
    },
  }));
}

// The checkout lock or storage event may still be queued. Compare the entire
// recorded basket and split, including changes that kept the command ID.
export function currentCashChoice(scope: string, draft: TicketDraft) {
  const live = readDraft(localStorage.getItem(acceptedKey(scope)));
  return !!live?.cashChoice && hashKey([live]) === hashKey([{
    ...draft, lines: journalLines(draft), acceptedDeviceId: draft.acceptedDeviceId ?? live.acceptedDeviceId,
  }]);
}

export function saveDraft(scope: string, draft: TicketDraft, previousAccepted?: string, opening = false) {
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  const recordedDevice = accepted ? requireAcceptedDevice(scope, accepted) : undefined;
  if (draft.acceptedDeviceId !== undefined && draft.acceptedDeviceId !== (recordedDevice ?? localStorage.getItem(deviceKey))) {
    throw new Error("Payment device changed");
  }
  const owns = accepted && [draft.commandId, draft.previousCommandId].includes(accepted.commandId);
  // Restoring the cart must never rewrite or demote the evidence for a pending sale.
  const frozen = localStorage.getItem(pendingKey(scope)) !== null || localStorage.getItem(reviewKey(scope)) !== null
    || localStorage.getItem(assignmentKey(scope)) || otherTerminal(scope);
  const protectedTender = needsTenderJournal(scope, draft);
  if (frozen && (protectedTender || previousAccepted || owns)) {
    if (draft.commandId === accepted?.commandId && protectedTender) return draft.commandId;
    throw new Error("Another tab is updating this ticket");
  }
  if (draft.lines.length && previousAccepted && previousAccepted !== accepted?.commandId) throw new Error("Payment changed in another tab");
  if (owns && ((accepted.ticketId && accepted.ticketId !== draft.ticketId)
    || (accepted.priorCashText && accepted.priorCashText !== draft.priorCashText
      && (previousAccepted !== accepted.commandId || draft.previousCommandId !== accepted.commandId))
    || (accepted.payments.length && (!draft.lines.length || !retainsPayments(accepted, draft, previousAccepted))))) {
    throw new Error("Payment changed in another tab");
  }
  if (!draft.lines.length) {
    // Checkout and review remove their own journals after confirming the outcome.
    const own = readDraft(sessionStorage.getItem(draftKey(scope)));
    if (own && !sameTicket(own, accepted)) closeTicket(scope, own);
    sessionStorage.removeItem(draftKey(scope));
    return;
  }
  if (!opening && ticketClosed(scope, ticketIdentity(draft))) throw new Error("Ticket already closed");
  if (completed(scope, draft.commandId) || (draft.previousCommandId && completed(scope, draft.previousCommandId))) throw new Error("Checkout already completed");
  if (accepted && (protectedTender || sameTicket(draft, accepted)) && !owns) throw new Error("A recorded tender changed in another tab");
  const lines = journalLines(draft);
  const acceptedDeviceId = protectedTender ? recordedDevice ?? deviceId() : undefined;
  const raw = JSON.stringify({ ...draft, lines, acceptedDeviceId });
  if (owns) retirePredecessor(scope, accepted);
  if (opening && draft.ticketId) {
    if (!acceptedDeviceId && !recordedDevice) deviceId();
    localStorage.setItem(openTicketKey(scope, draft.ticketId), "open");
  }
  if (protectedTender) {
    localStorage.setItem(acceptedKey(scope), raw);
    removeSessionCopy(scope, raw);
    return draft.commandId;
  } else {
    sessionStorage.setItem(draftKey(scope), raw);
    // A stale tab can name a previous command without having restored its journal.
    if (owns && (draft.commandId === accepted.commandId || previousAccepted === accepted.commandId)) {
      localStorage.removeItem(acceptedKey(scope));
    }
  }
}

// Older commands omitted the derived gross. Fill only the comparison copy,
// leaving every supplied amount and the original outgoing payload untouched.
export function withRecordedLineTotals(items: CreateOrderInput["items"], expected: CreateOrderInput["items"]) {
  return items.map((item, index) => ({
    ...item, lineTotal: item?.lineTotal === undefined ? expected[index]?.lineTotal : item.lineTotal,
  }));
}

// Split tenders are recorded in order. The final cash amount and change are
// derived on the till, so use the typed cash instead of cached display totals.
function matchesRecordedSale(draft: TicketDraft, command: CreateOrderInput) {
  if (draft.unconfirmedCashText !== undefined || draft.priorCashText || draft.pendingRemoval !== undefined || (draft.cashSessionId != null && draft.cashSessionId !== command.cashSessionId)) return false;
  const customer = draft.customerId ?? draft.payments.find(part => part.customerId)?.customerId;
  if (customer !== (command.customerId ?? undefined)) return false;
  const total = cartTotal(draft.lines, draft.orderDiscount);
  const paid = paymentTotal(draft.payments);
  if (!validAmount(total) || paid > total) return false;
  const due = cashRemaining(total, paid);
  const received = readMoney(draft.cashText) ?? 0;
  if (draft.cashText) {
    if (!due || received < due) return false;
  } else if (due && (draft.paymentMethod !== "card" || !draft.terminal?.terminalConfirmed)) return false;

  const expected = buildPosOrderInput({
    ...draft, paymentMethod: draft.cashText ? "cash" : draft.paymentMethod,
    cashReceived: received, changeDue: cashChangeDue(due, received),
  }, command.cashierId, command.cashSessionId);

  const items = withRecordedLineTotals(command.items, expected.items);
  return command.heldOrderId === expected.heldOrderId && command.heldClaimKey === expected.heldClaimKey
    && hashKey([items, command.orderDiscount, command.payments]) === hashKey([expected.items, expected.orderDiscount, expected.payments]);
}

export function pendingCheckout(scope: string, cashierId?: string, registerId?: string | null): PendingCheckout | null {
  const raw = localStorage.getItem(pendingKey(scope));
  if (raw === null) return null;
  const command: PendingCheckout = JSON.parse(raw);
  if (!command?.cashSessionId || typeof command.cashSessionId !== "string" || !command.cashierId
    || !command.idempotencyKey || typeof command.idempotencyKey !== "string"
    || (cashierId !== undefined && command.cashierId !== cashierId)
    || (registerId !== undefined && command.expectedRegisterId !== undefined && command.expectedRegisterId !== registerId)
    || !Array.isArray(command.items) || !command.items.length
    || !Array.isArray(command.payments) || !command.payments.length) {
    throw new Error("Invalid pending checkout");
  }
  // The posting tab must be able to check its own draft in finishCheckout.
  // A supervisor inspecting a different cashier's journal doesn't need it.
  if (cashierId !== undefined) readDraft(sessionStorage.getItem(draftKey(scope)));
  // Some older checkouts have no accepted draft. When present it fixes the
  // original key, drawer, items and tenders. Never generate a device ID on a read.
  const rawAccepted = localStorage.getItem(acceptedKey(scope));
  if (rawAccepted !== null) {
    const accepted = readDraft(rawAccepted);
    if (!accepted || cashReturnMarker(scope, accepted.commandId) !== null || command.idempotencyKey !== acceptedSaleKey(scope, accepted)
      || !matchesRecordedSale(accepted, command)) {
      throw new Error("Recorded payment identity changed");
    }
  }
  if (!validDiscount(command.orderDiscount) || command.items.some(item =>
    typeof item?.name !== "string" || !optionalText(item.nameAr) || !optionalText(item.sku) || !optionalText(item.barcode)
    || !Number.isFinite(item.quantity) || !validAmount(item.unitPrice) || (item.lineTotal != null && !validAmount(item.lineTotal))
    || !validDiscount(item.discount) || !validModifiers(item.modifiers))) throw new Error("Invalid saved item");
  if (!command.payments.every(validPayment)) throw new Error("Invalid saved payment");
  return command;
}

export function startCheckout(scope: string, input: CreateOrderInput, ticketId?: string): PendingCheckout {
  if (otherTerminal(scope) || localStorage.getItem(reviewKey(scope)) !== null || localStorage.getItem(assignmentKey(scope)) || pendingCheckout(scope) || pendingHold(scope)) {
    throw new Error("Ticket is being updated");
  }
  if (input.idempotencyKey && completed(scope, input.idempotencyKey)) throw new Error("Checkout already completed");
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  const identity = accepted?.ticketId ?? (input.idempotencyKey && "legacy." + input.idempotencyKey);
  if ((ticketId && ticketId !== accepted?.ticketId) || ticketClosed(scope, identity)) {
    throw new Error("Ticket already closed");
  }
  if (accepted?.pendingRemoval !== undefined) throw new Error("Payment reversal needs review");
  if (accepted && (cashReturnMarker(scope, accepted.commandId) !== null
    || accepted.commandId !== input.idempotencyKey || !matchesRecordedSale(accepted, input))) {
    throw new Error("Reconcile the recorded tender first");
  }
  const { approvalToken: _approval, idempotencyKey, ...command } = input;
  // Validate this exact edit above, but post all copies under one sale key.
  const key = accepted ? acceptedSaleKey(scope, accepted) : deviceId() + "." + (idempotencyKey || createClientId());
  const action = { ...command, idempotencyKey: key };
  localStorage.setItem(pendingKey(scope), JSON.stringify(action));
  return action;
}

export function finishCheckout(scope: string, key: string, posted: boolean, expected?: PendingCheckout) {
  if (localStorage.getItem(reviewKey(scope)) !== null) throw new CashReviewConflict();
  const pending = pendingCheckout(scope);
  if (expected && JSON.stringify(pending) !== JSON.stringify(expected)) return { clear: false, original: false };
  const ownDraft = readDraft(sessionStorage.getItem(draftKey(scope)));
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  const match = (draft: TicketDraft | null) => !!draft && key.endsWith("." + saleId(scope, draft));
  const acceptedMatches = match(accepted);
  if (accepted && acceptedMatches && (acceptedSaleKey(scope, accepted) !== key || cashReturnMarker(scope, accepted.commandId) !== null)) {
    throw new CashReviewConflict();
  }
  const ownMatches = match(ownDraft) || (!!ownDraft && acceptedMatches && sameTicket(ownDraft, accepted));
  const original = posted && pending?.idempotencyKey === key && localStorage.getItem(completionKey(scope)) !== key;
  if (posted) {
    // Publish before clearing. The posting tab may have lost the response while a peer recovered it.
    if (original) localStorage.setItem(completionKey(scope), key);
    if (acceptedMatches && accepted) closeAcceptedTicket(scope, accepted);
    else if (ownMatches) closeTicket(scope, ownDraft);
    if (pending?.heldOrderId && pending.idempotencyKey === key) sessionStorage.removeItem(scope + ".claim." + pending.heldOrderId);
    if (ownMatches) sessionStorage.removeItem(draftKey(scope));
  }
  if (pending?.idempotencyKey === key) localStorage.removeItem(pendingKey(scope));
  return { clear: ownDraft ? ownMatches : !accepted || acceptedMatches, original };
}

export function unsettledTicket(scope: string) {
  const draft = loadDraft(scope);
  return !!localStorage.getItem(movementKey(scope)) || !!savedTenderKey(scope) || !!pendingCheckout(scope) || !!pendingHold(scope) || !!localStorage.getItem(terminalKey(scope)) || !!localStorage.getItem(acceptedKey(scope)) || localStorage.getItem(reviewKey(scope)) !== null
    || (!!draft && needsTenderJournal(scope, draft));
}

export class CashReviewConflict extends Error {
  constructor() { super("Cash return could not be verified"); }
}

type CashReview = {
  key: string;
  commandId?: string;
  claim: string | null;
  cash?: ReturnType<typeof uncertainCash>;
  removingClaim?: true;
};

// A blank or unusable edit can still represent cash in the drawer. Scanner
// input stays private unless the till explicitly identified two cash choices.
export function uncertainCash(draft: TicketDraft, claim: string | null) {
  if (!draft.priorCashText && draft.unconfirmedCashText === undefined
    && !(claim && !readMoney(draft.cashText))) return;
  return {
    previous: draft.priorCashText ? readMoney(draft.priorCashText) : null,
    alternative: draft.cashChoice ? readMoney(draft.unconfirmedCashText!) : null,
  };
}

// Older locks contain only the sale key. Never adopt a live claim for them.
function readCashReview(lock: string): CashReview {
  if (!lock.startsWith("{")) return { key: lock, claim: null };
  let review: CashReview;
  try { review = JSON.parse(lock); } catch { throw new CashReviewConflict(); }
  if (typeof review?.key !== "string" || typeof review.commandId !== "string" || !review.commandId
    || !(review.claim === null || (typeof review.claim === "string" && review.claim))
    || (review.removingClaim !== undefined && (review.removingClaim !== true || !review.claim))) throw new CashReviewConflict();
  return review;
}

// Only a matching completion can finish an interruption after the accepted
// ticket disappeared. Record intent before deleting a claim, so losing it
// earlier cannot look like our successful cleanup.
function releaseCashReview(scope: string, lock: string, review: CashReview) {
  const slot = reviewKey(scope);
  if (localStorage.getItem(slot) !== lock || localStorage.getItem(completionKey(scope)) !== review.key
    || localStorage.getItem(acceptedKey(scope)) !== null) throw new CashReviewConflict();
  if (review.commandId) {
    const marker = returnKey(scope, review.commandId);
    const current = localStorage.getItem(marker);
    if (current !== review.claim && !(current === null && review.removingClaim)) throw new CashReviewConflict();
    if (current !== null) {
      if (!review.removingClaim) {
        lock = JSON.stringify({ ...review, removingClaim: true });
        localStorage.setItem(slot, lock);
      }
      if (localStorage.getItem(slot) !== lock || localStorage.getItem(marker) !== current) throw new CashReviewConflict();
      localStorage.removeItem(marker);
    }
    if (localStorage.getItem(marker) !== null) throw new CashReviewConflict();
  } else if (deviceStorageKeys().some(name => name.startsWith(returnKey(scope, "")))) {
    // The old lock cannot identify which edit was reviewed after a crash.
    throw new CashReviewConflict();
  }
  if (localStorage.getItem(slot) !== lock) throw new CashReviewConflict();
  localStorage.removeItem(slot);
  window.dispatchEvent(new Event("pos:payment-access"));
}

export function reviewedCash(scope: string) {
  const lock = localStorage.getItem(reviewKey(scope));
  if (lock === null) return null;
  const review = readCashReview(lock);
  const { key } = review;
  const device = localStorage.getItem(deviceKey);
  if (!device?.trim() || !key.startsWith(device + ".") || key.length <= device.length + 1
    || localStorage.getItem(pendingKey(scope)) !== null || localStorage.getItem(holdKey(scope)) !== null) throw new CashReviewConflict();
  const record = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (!record) {
    releaseCashReview(scope, lock, review);
    return null;
  }
  if (review.removingClaim || (review.commandId !== undefined && review.commandId !== record.commandId)
    || cashReturnMarker(scope, record.commandId) !== review.claim) throw new CashReviewConflict();
  if (!record.cashSessionId || key !== acceptedSaleKey(scope, record)) throw new CashReviewConflict();
  const cash = uncertainCash(record, review.claim);
  if (review.cash !== undefined && JSON.stringify(review.cash) !== JSON.stringify(cash)) throw new CashReviewConflict();
  return { key, cashSessionId: record.cashSessionId, lock, record, cash, needsCashBinding: !!cash && review.cash === undefined };
}

export function finishReviewedCash(scope: string, key: string, expected?: string, cashChecked = false) {
  if (expected !== undefined && localStorage.getItem(reviewKey(scope)) !== expected) throw new CashReviewConflict();
  const review = reviewedCash(scope);
  if (!review || review.key !== key) return null;
  // A lock records the entry before the request. Only a supervisor's confirmed
  // response can start cleanup. A cashier can resume it after that point.
  if (review.needsCashBinding || (review.cash && !cashChecked && localStorage.getItem(completionKey(scope)) !== key)) {
    throw new CashReviewConflict();
  }
  let lock = review.lock;
  // A confirmed old lock can now bind the known command and verified absence.
  // This also makes a crash after removing the ticket safe to resume.
  if (!lock.startsWith("{")) {
    lock = JSON.stringify({ key, commandId: review.record.commandId, claim: null });
    localStorage.setItem(reviewKey(scope), lock);
  }
  if (reviewedCash(scope)?.lock !== lock) throw new CashReviewConflict();
  localStorage.setItem(completionKey(scope), key);
  closeAcceptedTicket(scope, review.record, lock);
  releaseCashReview(scope, lock, readCashReview(lock));
  return review.record;
}

export function clearReviewedCash(scope: string, key: string, expected?: string) {
  const own = readDraft(sessionStorage.getItem(draftKey(scope)));
  const accepted = finishReviewedCash(scope, key, expected);
  return !!accepted && (!own || sameTicket(own, accepted));
}

/** Store-wide drawer, local browser only. Count keys, never open a colleague's journal. */
export function unresolvedCount(storeId: string): number | null {
  const prefix = branchTickets(storeId);
  const scopes = new Set<string>();
  try {
    for (const key of deviceStorageKeys()) {
      if (!key.startsWith(prefix) || !(isTicketJournal(key) || /\.(taking|tender|movement)$/.test(key))) continue;
      scopes.add(key.slice(0, key.lastIndexOf(".")));
    }
    return scopes.size;
  } catch { return null; }
}

type Assignment = { registerId: string; commandId: string };

export function pendingAssignment(storeId: string, userId: string) {
  const key = assignmentKey(ticketScope(storeId, userId));
  return localStorage.getItem(key) || sessionStorage.getItem(key);
}

/** Only an authenticated refresh with no register may lift an abandoned selection.
 * The original tender stays protected until the operator explicitly reconciles it. */
export function clearSelectionIntent(storeId: string, userId: string, expected: string) {
  const { commandId, registerId }: Assignment = JSON.parse(expected);
  if (!commandId || !registerId) throw new Error("Invalid register assignment");
  cancelAssignment(storeId, userId, registerId, commandId);
  window.dispatchEvent(new Event("pos:payment-access"));
}

function moveCandidate(from: string, to: string, commandId: string) {
  if (localStorage.getItem(movementKey(from)) || localStorage.getItem(movementKey(to)) || savedTenderKey(from) || savedTenderKey(to) || localStorage.getItem(reviewKey(from)) !== null || localStorage.getItem(reviewKey(to)) !== null || pendingCheckout(from) || pendingHold(from) || pendingCheckout(to) || pendingHold(to)
    || localStorage.getItem(terminalKey(from)) || localStorage.getItem(terminalKey(to))) throw new Error("Ticket is posting");
  const draft = loadDraft(from);
  const other = loadDraft(to);
  const sourceTender = acceptedCommand(from);
  const targetTender = acceptedCommand(to);
  if (!draft?.lines.length || draft.commandId !== commandId || (other && other.commandId !== commandId) ||
    (sourceTender && sourceTender !== commandId) ||
    (targetTender && targetTender !== commandId) || completed(to, commandId)) throw new Error("Check tickets first");
  return draft;
}

/** A register is being added to a branch that already has a sale in progress. */
export function prepareAssignment(storeId: string, userId: string, registerId: string, commandId: string) {
  const from = ticketScope(storeId, userId);
  const to = ticketScope(storeId, userId, registerId);
  const draft = moveCandidate(from, to, commandId);
  const storage = needsTenderJournal(from, draft) ? localStorage : sessionStorage;
  const prior = storage.getItem(assignmentKey(from));
  const intent = JSON.stringify({ registerId, commandId });
  if (prior && prior !== intent) throw new Error("Register assignment in progress");
  storage.setItem(assignmentKey(from), intent);
  return draft.heldOrderId ? { heldOrderId: draft.heldOrderId, heldClaimKey: draft.heldClaimKey } : undefined;
}

/** Executed on confirmed selection or session refresh. Never overwrite a different sale. */
export function finishAssignment(storeId: string, userId: string, registerId: string) {
  const from = ticketScope(storeId, userId);
  const to = ticketScope(storeId, userId, registerId);
  for (const storage of [localStorage, sessionStorage]) {
    const key = assignmentKey(from);
    const raw = storage.getItem(key);
    if (!raw) continue;
    const assignment: Assignment = JSON.parse(raw);
    if (assignment.registerId !== registerId) continue;
    const { commandId } = assignment;
    const source = readDraft(storage.getItem(storage === localStorage ? acceptedKey(from) : draftKey(from)));
    if (source && source.commandId !== commandId) throw new Error("Unresolved register assignment");
    if (source) {
      const draft = moveCandidate(from, to, commandId);
      const ticket = ticketIdentity(draft);
      // Resuming after a failed source cleanup must keep the same replacement.
      const state = localStorage.getItem(openTicketKey(from, ticket))?.replace(/^closed\./, "");
      const protectedTender = saveDraft(to, draft, undefined, true);
      if (state?.startsWith("retry.")) localStorage.setItem(openTicketKey(to, ticket), state);
      if (draft.heldOrderId && draft.heldClaimKey && !protectedTender) {
        sessionStorage.setItem(to + ".claim." + draft.heldOrderId, draft.heldClaimKey);
        sessionStorage.removeItem(from + ".claim." + draft.heldOrderId);
      }
      if (protectedTender) closeAcceptedTicket(from, draft);
      else {
        closeTicket(from, draft);
        sessionStorage.removeItem(draftKey(from));
      }
    }
    storage.removeItem(key);
  }
}


export function cancelAssignment(storeId: string, userId: string, registerId: string, commandId: string) {
  const key = assignmentKey(ticketScope(storeId, userId));
  const expected = JSON.stringify({ registerId, commandId });
  for (const storage of [localStorage, sessionStorage]) {
    if (storage.getItem(key) === expected) storage.removeItem(key);
  }
}
