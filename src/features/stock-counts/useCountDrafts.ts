import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { countSession, observationLimit } from "@/services/countObservations";
import { ApiError } from "@/services/http";
import type { StockCount, StockCountItem } from "@/types";
import { readQuantity, type QuantityDraft } from "@/utils/numbers";
import { changed, type Draft, type Drafts, hasEdit, scanUnit, setCount, validCount } from "./counts";
import { draftSlot, persist, readsTotals, rememberTotals, restore } from "./draftStorage";

export function useCountDrafts(count: StockCount, onSaved: (c: StockCount) => void, refresh: () => Promise<void>) {
  const { t } = useI18n();
  const network = useNetworkStatus();
  const [{ slot, sameSession }] = useState(() => ({ slot: draftSlot(count.id), sameSession: countSession() }));
  const [drafts, setDrafts] = useState(() => restore(slot, count));
  const [totals, setTotals] = useState(() => readsTotals(slot));
  const live = useRef(drafts);
  const [last, setLast] = useState<{ id: string; key: string; before?: Draft; manual: boolean }>();
  const [newer, setNewer] = useState<string[]>([]);
  const edited = count.items.filter(item => hasEdit(item, drafts[item.id]));
  const conflict = edited.find(row => changed(row, drafts[row.id]));
  const pending = edited.filter(row => drafts[row.id].pending)
    .sort((a, b) => drafts[a.id].pending!.index - drafts[b.id].pending!.index);
  const fresh = edited.filter(row => !drafts[row.id].pending);
  const invalid = fresh.find(row => !row.available || !validCount(drafts[row.id].text, row) || changed(row, drafts[row.id]));
  const ready = !invalid;
  const valid = pending.length ? pending.every(row => validCount(drafts[row.id].text, row)) : ready && fresh.length > 0;

  const active = useRef(false);
  const saving = useRef(false);
  const latest = useRef(count);
  useLayoutEffect(() => {
    active.current = true;
    latest.current = count;
    if (count.status !== "counting") {
      persist(slot, {});
      rememberTotals(slot, false);
    }
    return () => { active.current = false; };
  }, [count, slot]);
  const inScope = useCallback(() => active.current && sameSession() && latest.current.id === count.id &&
    latest.current.status === count.status, [sameSession, count.id, count.status]);
  const current = useCallback(() => inScope() && count.status === "counting", [inScope, count.status]);
  const replace = useCallback((next: Drafts, required = false) => {
    persist(slot, next, required);
    live.current = next;
    setDrafts(next);
  }, [slot]);
  const edit = useCallback((row: StockCountItem, change: (old: Drafts) => Drafts) => {
    const draft = live.current[row.id];
    if (!current() || saving.current || !row.available || draft?.pending || (draft && changed(row, draft))) return false;
    const next = change(live.current);
    if (next === live.current) return false;
    replace(next);
    return true;
  }, [current, replace]);
  const update = useCallback((row: StockCountItem, entry: QuantityDraft | string) => {
    if (edit(row, old => setCount(old, row, entry))) {
      // Entering a total completes the same scan. A separate edit ends the undo window.
      setLast(scan => scan?.manual && scan.id === row.id ? scan : undefined);
    }
  }, [edit]);
  const scan = (row: StockCountItem, key: string, manual = false) => {
    // Hardware events can arrive together before React renders the previous scan.
    const before = live.current[row.id];
    const accepted = edit(row, old => manual
      ? setCount(old, row, before?.entry ?? before?.text ?? "", key)
      : scanUnit(old, row, key));
    if (accepted) setLast({ id: row.id, key, before, manual });
    return accepted;
  };
  const undo = (row: StockCountItem) => {
    if (!last || last.id !== row.id || !live.current[row.id] || live.current[row.id] !== drafts[row.id]) return;
    if (edit(row, old => {
      const next = { ...old };
      if (last.before) next[row.id] = last.before;
      else delete next[row.id];
      return next;
    })) setLast(undefined);
  };
  const clear = useCallback((ids?: string[]) => {
    if (!current() || saving.current) return;
    const next = { ...live.current };
    for (const id of ids ?? Object.keys(next)) if (!next[id]?.pending) delete next[id];
    setLast(undefined);
    replace(next);
  }, [current, replace]);

  const save = useMutation({
    mutationFn: async () => {
      if (saving.current || !current() || drafts !== live.current || !valid) throw new Error("Count unavailable");
      saving.current = true;
      setLast(undefined);
      const updates = new Map<string, StockCountItem>();
      const superseded = new Set<string>();
      // An unconfirmed PATCH is its own chunk. Never mix in new or previously unsent lines.
      const chunks = pending.length ? [pending] : [];
      if (ready) for (let i = 0; i < fresh.length; i += observationLimit) chunks.push(fresh.slice(i, i + observationLimit));
      let failed: string | undefined;
      let attempted: StockCountItem[] = [];
      try {
        if (network.status === "offline") await network.retry();
        for (const chunk of chunks) {
          if (!current()) throw new Error("Session changed");
          attempted = chunk;
          const lines = chunk.map(({ id: itemId }) => {
            const { text, revision, stockVersion, scannedCodes } = drafts[itemId];
            return { itemId, input: { revision, stockVersion, scannedCodes, countedQuantity: readQuantity(text)! } };
          });
          const checkpoint = (keys: string[]) => {
            if (!current()) throw new Error("Session changed");
            const next = { ...live.current };
            lines.forEach(({ itemId }, index) => {
              const draft = drafts[itemId];
              if (draft.pending && draft.pending.key !== keys[index]) {
                replace({ ...next, [itemId]: { ...draft, pending: undefined, rejected: true } });
                throw new Error("Count reservation changed");
              }
              next[itemId] = { ...draft, pending: { key: keys[index], index } };
            });
            replace(next, true);
          };
          failed = lines.length === 1 ? lines[0].itemId : undefined;
          const { items: accepted, stopped } = failed
            ? { items: [await api.stockCounts.updateItem(count.id, failed, lines[0].input, checkpoint)], stopped: null }
            : await api.stockCounts.updateItems(count.id, lines, checkpoint);
          if (!current()) throw new Error("Session changed");

          if (accepted.length) {
            const next = { ...live.current };
            for (const item of accepted) {
              updates.set(item.id, item);
              delete next[item.id];
            }
            replace(next);
            const items = latest.current.items.map(row => {
              const saved = updates.get(row.id);
              if (!saved) return row;
              const latestItem = saved.revision > row.revision ||
                (saved.revision === row.revision && saved.stockVersion >= row.stockVersion) ? saved : row;
              if (latestItem.revision > drafts[row.id].revision + 1) superseded.add(row.id);
              return latestItem;
            });
            setNewer([...superseded]);
            onSaved({ ...latest.current, items, countedLines: items.filter(i => i.countedQuantity != null).length });
          }
          if (stopped) {
            failed = stopped.itemId;
            throw new ApiError(stopped.status, "COUNT_STOPPED", "Count stopped", stopped.fields);
          }
        }
        if (!superseded.size && ready) toast.success(t("count.accepted"));
      } catch (error) {
        if (current() && error instanceof ApiError && [409, 422].includes(error.status) && error.code !== "NON_JSON_RESPONSE") {
          // A definite stop leaves the rest of this batch unsent, even though it reserved keys.
          const next = { ...live.current };
          for (const { id } of attempted) if (next[id]) next[id] = { ...drafts[id], pending: undefined };
          if (failed && next[failed]) {
            const scanInvalid = Object.keys(error.fields ?? {}).some(key => key.endsWith("scannedCodes"));
            next[failed] = { ...next[failed], rejected: true, scanInvalid };
          }
          replace(next);
          await refresh().catch(() => undefined);
        }
        throw error;
      } finally {
        saving.current = false;
      }
    },
  });
  return {
    drafts, valid, save, inScope, dirty: edited.length > 0, clear, conflict, pending: pending.length > 0, newer,
    update, invalid, last, scan, undo, totals, draftCount: edited.length,
    chooseTotals: (next: boolean) => { setTotals(next); rememberTotals(slot, next); },
  };
}
