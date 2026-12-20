import { runtimeConfig } from "@/config/env";
import type { CreateHeldOrderInput } from "@/services/api/heldOrders";
import type { CreateOrderInput } from "@/services/api/orders";
import type { PosCartSnapshot } from "@/features/pos/types";
import { createClientId } from "@/utils/runtime";

export type PendingCheckout = Omit<CreateOrderInput, "approvalToken" | "idempotencyKey"> & { idempotencyKey: string };
export interface TicketDraft extends PosCartSnapshot {
  cashText: string;
  commandId: string;
  previousCommandId?: string;
  cashSessionId?: string;
}

export const ticketScope = (storeId: string, userId: string, registerId?: string) =>
  ["pos.v2", runtimeConfig.apiMode, storeId, userId, registerId || "counter"].join(".");
export const pendingKey = (scope: string) => scope + ".pending";
export const holdKey = (scope: string) => scope + ".hold";
export const draftKey = (scope: string) => scope + ".draft";

export function pendingHold(scope: string): CreateHeldOrderInput | null {
  const raw = localStorage.getItem(holdKey(scope));
  if (!raw) return null;
  const input: CreateHeldOrderInput = JSON.parse(raw);
  if (!input?.idempotencyKey || !input.items?.length || !input.paymentMethod || input.approvalToken) throw new Error("Invalid pending hold");
  return input;
}

export function acceptedCommand(scope: string) {
  return readDraft(localStorage.getItem(acceptedKey(scope)))?.commandId;
}

// Unpaid drafts stay in their tab. Recorded tenders must survive the tab closing.
export const acceptedKey = (scope: string) => scope + ".accepted";

function readDraft(raw: string | null): TicketDraft | null {
  if (!raw) return null;
  const draft: TicketDraft = JSON.parse(raw);
  if (!Array.isArray(draft?.lines) || !draft.commandId || !Array.isArray(draft.payments)) throw new Error("Invalid saved draft");
  return draft;
}

export function loadDraft(scope: string) {
  return readDraft(sessionStorage.getItem(draftKey(scope))) ?? readDraft(localStorage.getItem(acceptedKey(scope)));
}

export function saveDraft(scope: string, draft: TicketDraft, previousAccepted?: string) {
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (draft.lines.length && previousAccepted && previousAccepted !== accepted?.commandId) throw new Error("Payment changed in another tab");
  const owns = accepted && [draft.commandId, draft.previousCommandId].includes(accepted.commandId);
  if (!draft.lines.length) {
    sessionStorage.removeItem(draftKey(scope));
    return;
  }
  if (draft.payments.length && accepted && !owns) throw new Error("A recorded tender changed in another tab");
  const lines = draft.lines.map(({ product, ...line }) => ({
    ...line, product: {
      id: product.id, storeId: product.storeId, categoryId: product.categoryId,
      name: product.name, nameAr: product.nameAr, active: product.active, unit: product.unit,
      price: product.price, modifierGroupIds: product.modifierGroupIds,
    },
  }));
  const raw = JSON.stringify({ ...draft, lines });
  if (draft.payments.length) {
    localStorage.setItem(acceptedKey(scope), raw);
    sessionStorage.removeItem(draftKey(scope));
  } else {
    sessionStorage.setItem(draftKey(scope), raw);
    if (owns) localStorage.removeItem(acceptedKey(scope));
  }
}

export function pendingCheckout(scope: string): PendingCheckout | null {
  const raw = localStorage.getItem(pendingKey(scope));
  if (!raw) return null;
  const command: PendingCheckout = JSON.parse(raw);
  if (!command?.cashSessionId || !command.cashierId || !command.idempotencyKey || !command.items?.length || !command.payments?.length) {
    throw new Error("Invalid pending checkout");
  }
  return command;
}

export function startCheckout(scope: string, input: CreateOrderInput): PendingCheckout {
  if (pendingCheckout(scope)) throw new Error("Pending checkout");
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (accepted && accepted.commandId !== input.idempotencyKey) throw new Error("Reconcile the recorded tender first");
  const { approvalToken: _approval, idempotencyKey, ...command } = input;
  // Bind the retry to this browser and to a distinct checkout, even for identical baskets.
  const deviceKey = "pos.v2.device";
  const device = localStorage.getItem(deviceKey) || createClientId();
  localStorage.setItem(deviceKey, device);
  const action = { ...command, idempotencyKey: device + "." + (idempotencyKey || createClientId()) };
  localStorage.setItem(pendingKey(scope), JSON.stringify(action));
  return action;
}

export function finishCheckout(scope: string, key: string, posted: boolean) {
  const pending = pendingCheckout(scope);
  const ownDraft = readDraft(sessionStorage.getItem(draftKey(scope)));
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  const match = (draft: TicketDraft | null) => !!draft && key.endsWith("." + draft.commandId);
  if (posted) {
    if (match(ownDraft)) sessionStorage.removeItem(draftKey(scope));
    if (match(accepted)) localStorage.removeItem(acceptedKey(scope));
  }
  if (pending?.idempotencyKey === key) localStorage.removeItem(pendingKey(scope));
  return !ownDraft || match(ownDraft);
}

export function unsettledTicket(scope: string) {
  const draft = loadDraft(scope);
  return !!pendingCheckout(scope) || !!pendingHold(scope) || !!localStorage.getItem(acceptedKey(scope))
    || !!draft?.payments.length || !!draft?.terminal?.terminalConfirmed || !!draft?.cashText;
}
