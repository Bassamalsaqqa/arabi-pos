import { useLayoutEffect, useState } from "react";
import { runtimeConfig } from "@/config/env";
import { documentOwner, documentRegister, documentScope } from "@/services/preferences";
import { createClientId } from "@/utils/runtime";
import { ApiError } from "@/services/http";
import type { PurchaseOrder, PurchaseOrderDraftInput } from "@/types";
import { measuredUnit, type QuantityDraft } from "@/utils/numbers";
import { outstanding } from "@/utils/purchases";
import { draftItem, type DraftLine } from "./purchaseDraft";
import type { ReceiptRow } from "./receiptDraft";
import { reasons, type ScanIssue } from "./scanIssues";

type Base = { issues?: ScanIssue[]; each: boolean; note: string };
type Delivery = Base & { lines: DraftLine[]; supplier: string; date: string };
type Receipt = Base & { rows: ReceiptRow[]; invoice: string; discount: string; dueDate: string; createBill: boolean };

function validEntry(entry: QuantityDraft, unit: string) {
  return typeof entry?.text === "string" && typeof entry.small === "boolean" && (!entry.small || measuredUnit(unit));
}
function validLine(line: DraftLine | ReceiptRow) {
  return (line.unitCost === undefined || typeof line.unitCost === "string") &&
    (line.scannedCodes === undefined || (Array.isArray(line.scannedCodes) && line.scannedCodes.length > 0 && line.scannedCodes.length <= 2 &&
      line.scannedCodes.every(code => typeof code === "string" && code.trim())));
}

function delivery(data: Delivery) {
  if (typeof data.supplier !== "string" || typeof data.date !== "string" || !Array.isArray(data.lines) ||
    data.lines.length > 200 || new Set(data.lines.map(line => line.productId)).size !== data.lines.length ||
    !data.lines.every(line => typeof line.productId === "string" && ["piece", "box", "kg", "liter"].includes(line.unit) &&
      (line.estimate == null || Number.isFinite(line.estimate)) && validEntry(line.quantity, line.unit) && validLine(line))) return;
  return data;
}

function identity(item: ReceiptRow["item"]) {
  return { id: item.id, productId: item.productId, unit: item.unit, remaining: outstanding(item) };
}

function receipt(data: Receipt, order: PurchaseOrder, legacy: boolean) {
  const expected = order.items.filter(item => outstanding(item) > 0);
  if (![data.invoice, data.discount, data.dueDate].every(value => typeof value === "string") || typeof data.createBill !== "boolean" ||
    !Array.isArray(data.rows) || data.rows.length !== expected.length || !data.rows.every((row, i) =>
      row.item.id === expected[i].id && (legacy || (row.item.productId === expected[i].productId && row.item.unit === expected[i].unit &&
        "remaining" in row.item && row.item.remaining === outstanding(expected[i]))) &&
      validLine(row) && (row.piecesPerScan === undefined || typeof row.piecesPerScan === "string") &&
      [row.accepted, row.damaged, row.rejected, row.backordered].every(entry => validEntry(entry, expected[i].unit)))) return;
  // Quantities, units and costs on the order always come from the current server response.
  return { ...data, rows: data.rows.map((row, i) => ({ ...row, item: expected[i] })) };
}

// A separate slot prevents a queued edit from overwriting an in-flight command.
type Command = { key: string; body: PurchaseOrderDraftInput };
function validCommand(command: Command, data: Delivery, attempt?: string) {
  if (!attempt || command.key !== attempt || !data.lines.length || data.issues?.length) return false;
  const items = data.lines.map(line => draftItem(line, line.unitCost ?? line.estimate?.toFixed(2) ?? ""));
  return items.every(Boolean) &&
    JSON.stringify(command.body) === JSON.stringify({
      supplierId: data.supplier, expectedDate: data.date || undefined, note: data.note.trim() || undefined, items,
    });
}

type Recovery<T> = {
  slot?: string; reserved?: string | null; command?: Command;
  key?: string; legacy?: string; raw?: string | null; saved?: T; unreadable?: boolean; attempt?: string;
};

function read<T extends Base>(id: string | undefined, validate: (data: T, legacy: boolean) => T | undefined, replay = false): Recovery<T> {
  const owner = documentOwner();
  if (!id || !owner) return {};
  const key = "pos.receiving.v2:" + JSON.stringify([runtimeConfig.apiMode, owner.tenantId, owner.storeId, documentRegister(), owner.userId, id]);
  const legacy = "pos.receiving.v1:" + runtimeConfig.apiMode + ":" + documentScope() + ":" + id;
  let raw: string | null | undefined;
  try {
    raw = localStorage.getItem(key);
    // The existing exact command always takes priority over editable counts.
    if (replay) return { key, raw };
    const source = raw ?? sessionStorage.getItem(legacy);
    if (source === null) return { key, raw };
    const data: T & { attempt?: string } = JSON.parse(source);
    if (typeof data.each === "boolean" && typeof data.note === "string" && Array.isArray(data.issues) &&
      data.issues.every(issue => typeof issue.code === "string" && issue.code.trim() && reasons.includes(issue.reason) &&
        ["one", "each", "enter"].includes(issue.mode) && Number.isSafeInteger(issue.count) && issue.count > 0)) {
      const saved = validate(data, raw === null);
      if (saved) return { key, raw, saved, legacy: raw === null ? legacy : undefined,
        attempt: typeof data.attempt === "string" && data.attempt ? data.attempt : undefined };
    }
  } catch { /* Never merge a partial or unreadable snapshot into a new count. */ }
  return { key, raw, unreadable: true, legacy: raw === null ? legacy : undefined };
}

export function readDelivery(direct?: boolean): Recovery<Delivery> {
  const result = read<Delivery>(direct ? "delivery" : undefined, delivery);
  if (!result.key) return result;
  const slot = result.key + ".create";
  try {
    const reserved = localStorage.getItem(slot);
    if (reserved === null) return { ...result, slot, reserved };
    // Keep the original count recoverable even if cleanup stopped between removals.
    const { command, count } = JSON.parse(reserved);
    const saved = delivery(count);
    if (saved && typeof saved.each === "boolean" && typeof saved.note === "string" && Array.isArray(saved.issues) &&
      typeof count.attempt === "string" && validCommand(command, saved, count.attempt)) {
      return { key: result.key, raw: result.raw, saved, attempt: count.attempt, slot, reserved, command };
    }
  } catch { /* An inaccessible reservation must never allow a second create. */ }
  return { key: result.key, slot, unreadable: true };
}
export function readReceipt(order: PurchaseOrder, revision?: number) {
  return read<Receipt>(order.id + ":" + (revision ?? order.revision), (data, legacy) => receipt(data, order, legacy), revision !== undefined);
}

// Write the first edit immediately. Coalesce bursts, with a bounded delay even
// under continuous scanning. Always drain the latest committed render on exit.
export function useCheckpoint<T extends Base>(recovery: Recovery<T>, data: T) {
  const [command, setCommand] = useState(recovery.command);
  const [conflict, setConflict] = useState(false);
  const [failed, setFailed] = useState(!!recovery.key && recovery.raw === undefined);
  const [active, setActive] = useState(!!recovery.saved);
  const [state] = useState(() => {
    const { key, slot } = recovery;
    let reserved = recovery.reserved;
    let pending = recovery.command;
    let stale = false;
    let raw = recovery.raw;
    let legacy = recovery.legacy;
    let previous = data;
    let dirty = !!recovery.saved && (!!legacy || (!!slot && !recovery.attempt));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = recovery.attempt;
    const scope = documentScope();
    function current() {
      if (stale) return false;
      if (key && ((slot && localStorage.getItem(slot) !== reserved) || localStorage.getItem(key) !== raw)) {
        stale = true;
        clearTimeout(timer);
        setConflict(true);
        return false;
      }
      return true;
    }
    function checkPeer(event: StorageEvent) {
      if (event.key === key || event.key === slot || event.key === null) {
        try { current(); } catch { setFailed(true); }
      }
    }
    function flush(remove = false) {
      clearTimeout(timer);
      timer = undefined;
      if (!key) return true;
      try {
        if (!current() || (remove && pending)) return false;
        if (remove) {
          localStorage.removeItem(key);
          raw = null;
        } else if (dirty) {
          attempt ??= createClientId();
          const next = JSON.stringify({ ...previous, issues: previous.issues ?? [], attempt },
            (field, value) => field === "item" ? identity(value) : value);
          localStorage.setItem(key, next);
          raw = next;
        }
        if (legacy) sessionStorage.removeItem(legacy);
        legacy = undefined;
        dirty = false;
        setFailed(false);
        return true;
      } catch {
        setFailed(true);
        return false;
      }
    }
    function update(next: T) {
      if (!key || stale || pending || recovery.unreadable) return;
      const changed = (Object.keys(next) as (keyof T)[]).some(field =>
        next[field] !== previous[field] && (field !== "each" || raw !== null || dirty));
      if (!changed) return;
      previous = next;
      attempt = undefined;
      dirty = true;
      setActive(true);
      if (raw === null) flush();
      else timer ??= setTimeout(() => flush(), 150);
    }
    async function create(body: PurchaseOrderDraftInput, post: (data: PurchaseOrderDraftInput, key: string) => Promise<PurchaseOrder>) {
      if (!key || !slot) throw new Error("Missing count");
      const submit = async () => {
        if (scope !== documentScope() || !flush() || !attempt) throw new Error("Count changed");
        if (!pending) {
          const count = JSON.parse(raw ?? "null");
          const command = { key: attempt, body };
          if (!count || !validCommand(command, count, attempt)) throw new Error("Count changed");
          const next = JSON.stringify({ command, count });
          try { localStorage.setItem(slot, next); }
          catch (error) { setFailed(true); throw error; }
          reserved = next;
          pending = command;
          setCommand(pending);
        }
        if (!current()) throw new Error("Count changed");
        const release = (success: boolean) => {
          if (scope !== documentScope() || !current()) throw new Error("Count changed");
          if (success) {
            localStorage.removeItem(key);
            raw = null;
          } else {
            const original = JSON.stringify(JSON.parse(reserved!).count);
            if (raw !== original) localStorage.setItem(key, original);
            raw = original;
          }
          localStorage.removeItem(slot);
          reserved = null;
          pending = undefined;
          setCommand(undefined);
        };
        let order: PurchaseOrder;
        try {
          order = await post(pending.body, pending.key);
        } catch (error) {
          // A denied or interrupted retry cannot disprove a previous commit.
          if (error instanceof ApiError && error.code === "validation_failed" &&
            [409, 422].includes(error.status) && !error.fields?.idempotencyKey) release(false);
          throw error;
        }
        if (!order.id || order.storeId !== documentOwner()?.storeId || !Array.isArray(order.items) ||
          !Number.isSafeInteger(order.revision) || order.revision < 1) throw new Error("Unconfirmed order");
        release(true);
        return order;
      };
      return navigator.locks ? navigator.locks.request(slot, { ifAvailable: true }, lock => {
        if (!lock) throw new Error("Count in use");
        return submit();
      }) : submit();
    }
    const drain = () => { if (dirty) flush(); };
    return { update, drain, create, checkPeer, clear: () => flush(true), retry: () => flush(),
      prepare: () => scope === documentScope() && flush(), attempt: () => attempt };
  });
  useLayoutEffect(() => state.update(data), [data, state]);
  useLayoutEffect(() => {
    state.drain();
    if (!recovery.key) return;
    window.addEventListener("storage", state.checkPeer);
    window.addEventListener("pagehide", state.drain);
    document.addEventListener("visibilitychange", state.drain);
    return () => {
      window.removeEventListener("storage", state.checkPeer);
      window.removeEventListener("pagehide", state.drain);
      document.removeEventListener("visibilitychange", state.drain);
      state.drain();
    };
  }, [state, recovery.key]);
  return { ...state, command, conflict, failed, active, unreadable: !!recovery.unreadable, restored: !!recovery.saved };
}
