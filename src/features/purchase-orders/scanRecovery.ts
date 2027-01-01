import { useLayoutEffect, useRef, useState } from "react";
import { runtimeConfig } from "@/config/env";
import { documentOwner, documentScope } from "@/services/preferences";
import type { PurchaseOrder } from "@/types";
import { measuredUnit, type QuantityDraft } from "@/utils/numbers";
import { outstanding } from "@/utils/purchases";
import type { DraftLine } from "./purchaseDraft";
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
    (line.scannedCodes === undefined || (Array.isArray(line.scannedCodes) && line.scannedCodes.length <= 2 &&
      line.scannedCodes.every(code => typeof code === "string" && code.trim())));
}

function delivery(data: Delivery) {
  if (typeof data.supplier !== "string" || typeof data.date !== "string" || !Array.isArray(data.lines) ||
    data.lines.length > 200 || new Set(data.lines.map(line => line.productId)).size !== data.lines.length ||
    !data.lines.every(line => typeof line.productId === "string" && ["piece", "box", "kg", "liter"].includes(line.unit) &&
      (line.estimate == null || Number.isFinite(line.estimate)) && validEntry(line.quantity, line.unit) && validLine(line))) return;
  return data;
}

function receipt(data: Receipt, order: PurchaseOrder) {
  const expected = order.items.filter(item => outstanding(item) > 0);
  if (![data.invoice, data.discount, data.dueDate].every(value => typeof value === "string") || typeof data.createBill !== "boolean" ||
    !Array.isArray(data.rows) || data.rows.length !== expected.length || !data.rows.every((row, i) =>
      row.item.id === expected[i].id && validLine(row) && (row.piecesPerScan === undefined || typeof row.piecesPerScan === "string") &&
      [row.accepted, row.damaged, row.rejected, row.backordered].every(entry => validEntry(entry, expected[i].unit)))) return;
  // Quantities, units and costs on the order always come from the current server response.
  return { ...data, rows: data.rows.map((row, i) => ({ ...row, item: expected[i] })) };
}

function read<T extends Base>(key: string | undefined, validate: (data: T) => T | undefined) {
  if (!key) return { key };
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return { key };
    const data: T = JSON.parse(raw);
    if (typeof data.each === "boolean" && typeof data.note === "string" && Array.isArray(data.issues) &&
      data.issues.every(issue => typeof issue.code === "string" && issue.code.trim() && reasons.includes(issue.reason) &&
        ["one", "each", "enter"].includes(issue.mode) && Number.isSafeInteger(issue.count) && issue.count > 0)) {
      const saved = validate(data);
      if (saved) return { key, saved };
    }
  } catch { /* Never merge a partial or unreadable snapshot into a new count. */ }
  return { key, unreadable: true };
}

function slot(id: string) {
  return documentOwner() ? "pos.receiving.v1:" + runtimeConfig.apiMode + ":" + documentScope() + ":" + id : undefined;
}
export const readDelivery = (direct?: boolean) => read<Delivery>(direct ? slot("delivery") : undefined, delivery);
export function readReceipt(order: PurchaseOrder, direct: boolean, replay: boolean) {
  const key = direct ? undefined : slot(order.id + ":" + order.revision);
  // Never overlay local edits on a pending command. If the server rejects
  // it, subsequent new exceptions still belong to this order and revision.
  return replay ? { key, saved: undefined } : read<Receipt>(key, data => receipt(data, order));
}

// Start saving on the first exception. Keep subsequent corrections together
// until handoff to the existing document retry mechanism.
export function useCheckpoint<T extends Base>(recovery: { key?: string; saved?: T; unreadable?: boolean }, data: T) {
  const { key } = recovery;
  const active = useRef(!!recovery.saved);
  const [unreadable, setUnreadable] = useState(!!recovery.unreadable);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    if (!key || unreadable || (!active.current && !data.issues?.length)) return;
    active.current = true;
    try {
      sessionStorage.setItem(key, JSON.stringify(data, (field, value) => field === "item" ? { id: value.id } : value));
      setFailed(false);
    } catch { setFailed(true); }
  }, [data, key, unreadable]);
  function clear() {
    if (!key || (!active.current && !unreadable)) return true;
    try {
      sessionStorage.removeItem(key);
      active.current = false;
      setUnreadable(false);
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  }
  return { failed, unreadable, clear, restored: !!recovery.saved };
}
