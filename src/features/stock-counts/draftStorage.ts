import { measuredUnit } from "@/utils/numbers";
import type { StockCount } from "@/types";
import { documentScope } from "@/services/preferences";
import { countText, type Drafts } from "./counts";

export const draftSlot = (id: string) => "pos.count." + id + ":" + documentScope();

// A reload mid-count must not turn the next bulk scan into an increment.
export function readsTotals(slot: string) {
  try { return sessionStorage.getItem(slot + ".mode") === "total"; }
  catch { return false; }
}

export function rememberTotals(slot: string, totals: boolean) {
  try {
    if (totals) sessionStorage.setItem(slot + ".mode", "total");
    else sessionStorage.removeItem(slot + ".mode");
  } catch { /* The current screen still shows the selected mode. */ }
}

export function restore(slot: string, count: StockCount): Drafts {
  if (count.status !== "counting") return {};
  try {
    const stored = JSON.parse(sessionStorage.getItem(slot) ?? "{}");
    const drafts: Drafts = {};
    for (const { id, unit } of count.items) {
      const draft = stored[id];
      if (typeof draft?.text !== "string" || !Number.isSafeInteger(draft.revision) || !Number.isSafeInteger(draft.stockVersion)) continue;
      const { text, revision, stockVersion, scannedCodes, scanInvalid, rejected, pending } = draft;
      if (scannedCodes !== undefined && (!Array.isArray(scannedCodes) || !scannedCodes.every(key => typeof key === "string"))) continue;
      drafts[id] = { text, revision, stockVersion, scannedCodes, scanInvalid, rejected };
      const entry = draft.entry;
      if (typeof entry?.text === "string" && typeof entry.small === "boolean"
        && (!entry.small || measuredUnit(unit)) && countText(entry) === text) {
        drafts[id].entry = { text: entry.text, small: entry.small };
      }
      if (pending && !scanInvalid && !rejected) {
        if (typeof pending.key === "string" && pending.key.trim() && Number.isSafeInteger(pending.index)) {
          drafts[id].pending = { key: pending.key, index: pending.index };
        } else drafts[id].rejected = true;
      }
    }
    return drafts;
  } catch {
    return {};
  }
}

export function persist(slot: string, drafts: Drafts, required = false) {
  try {
    if (Object.keys(drafts).length) sessionStorage.setItem(slot, JSON.stringify(drafts));
    else sessionStorage.removeItem(slot);
  } catch (error) {
    // Keep live edits, but never dispatch without a recoverable checkpoint.
    if (required) throw error;
  }
}
