import type { CreateCashDrawerEventInput, TicketIdentity } from "@/types";
import { createClientId } from "@/utils/runtime";
import { runtimeConfig } from "@/config/env";
import { remoteWritesAllowed } from "./networkStatus";
import { ApiError } from "./http";
import { assignmentKey, branchTickets, movementKey, ticketScope } from "./ticketStorage";

type MovementIdentity = TicketIdentity & {
  kind: "movement";
  movementType: CreateCashDrawerEventInput["type"];
  movementAmount: number;
};

export function signedMovement({ type, direction, amount }: CreateCashDrawerEventInput) {
  return type === "safe_drop" || type === "pay_out" || (type === "correction" && direction === "out") ? -amount : amount;
}

function notify() {
  window.dispatchEvent(new Event("pos:payment-access"));
}

export function movementSlot(storeId: string) {
  return Object.keys(localStorage).find(key => key.startsWith(branchTickets(storeId)) && key.endsWith(".movement"));
}

/** Only a matching server entry or a verified supervisor decision may release an uncertain command. */
export function savedMovement(storeId: string, slot = movementSlot(storeId)) {
  if (!slot) return null;
  const raw = localStorage.getItem(slot);
  if (!raw) return null;
  const identity: MovementIdentity = JSON.parse(raw);
  if (identity.kind !== "movement" || !identity.key || !identity.cashierId || !identity.cashSessionId
    || !Number.isFinite(identity.movementAmount) || !identity.movementAmount
    || !["pay_in", "pay_out", "safe_drop", "correction"].includes(identity.movementType)
    || movementKey(ticketScope(storeId, identity.cashierId, identity.registerId ?? undefined)) !== slot)
    throw new Error("Invalid movement");
  const ensureCurrent = () => {
    if (localStorage.getItem(slot) !== raw) throw new Error("Movement changed");
  };
  return {
    identity, ensureCurrent, beginReview: ensureCurrent,
    tenders() { ensureCurrent(); return [{ method: "cash" as const, amount: identity.movementAmount }]; },
    finish(id: string) {
      if (!id) throw new Error("Unverified movement");
      ensureCurrent();
      localStorage.removeItem(slot);
      notify();
    },
  };
}

/** Never persist the PIN, approval grant or free text. A lookup after an interruption is read-only. */
export function recordMovement<T>(storeId: string, cashierId: string, registerId: string | undefined, cashSessionId: string,
  draft: CreateCashDrawerEventInput, send: (key: string) => Promise<T>,
) {
  const post = async () => {
    if (runtimeConfig.apiMode === "remote" && !remoteWritesAllowed()) throw new Error("movement/offline");
    const scope = ticketScope(storeId, cashierId, registerId);
    if (movementSlot(storeId) || localStorage.getItem(assignmentKey(scope))) throw new Error("Review previous movement");
    const identity: MovementIdentity = {
      key: createClientId(), kind: "movement", movementType: draft.type, movementAmount: signedMovement(draft),
      cashierId, cashSessionId, registerId: registerId ?? null,
    };
    const slot = movementKey(scope);
    const raw = JSON.stringify(identity);
    localStorage.setItem(slot, raw);
    if (localStorage.getItem(slot) !== raw) throw new Error("Could not save movement");
    notify();
    const clear = () => {
      if (localStorage.getItem(slot) === raw) localStorage.removeItem(slot);
      notify();
    };
    try {
      const result = await send(identity.key);
      clear();
      return result;
    } catch (error) {
      // A peer may already have inspected and cleared this command while our reply was in flight.
      if (localStorage.getItem(slot) !== raw) throw new Error("movement/reviewed");
      if (error instanceof ApiError && [401, 403, 404, 409, 422, 429].includes(error.status)) clear();
      throw error;
    }
  };
  if (!navigator.locks) return post();
  return navigator.locks.request(branchTickets(storeId) + "drawer", { ifAvailable: true }, lock => {
    if (!lock) throw new Error("Movement in progress");
    return post();
  });
}
