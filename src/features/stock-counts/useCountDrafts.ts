import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { scopedPreferenceKey } from "@/services/preferences";
import type { StockCount, StockCountItem } from "@/types";
import { readQuantity } from "@/utils/numbers";
import { changed, type Drafts, scanUnit, setCount, validCount } from "./counts";

function restore(slot: string, count: StockCount): Drafts {
  if (count.status !== "counting") return {};
  try {
    const stored = JSON.parse(sessionStorage.getItem(slot) ?? "{}");
    const drafts: Drafts = {};
    for (const row of count.items) {
      const draft = stored[row.id];
      if (draft?.scannedCodes && (!Array.isArray(draft.scannedCodes) || !draft.scannedCodes.every((key: unknown) => typeof key === "string"))) continue;
      if (typeof draft?.text === "string" && Number.isInteger(draft.revision) && Number.isInteger(draft.stockVersion)) drafts[row.id] = draft;
    }
    return drafts;
  } catch {
    return {};
  }
}

export function useCountDrafts(count: StockCount, onSaved: (c: StockCount) => void, refresh: () => Promise<void>) {
  const { t } = useI18n();
  const network = useNetworkStatus();
  const slot = scopedPreferenceKey("pos.count." + count.id);
  const [drafts, setDrafts] = useState<Drafts>(() => restore(slot, count));
  const edited = count.items.filter(item => drafts[item.id]);
  const valid = edited.every(item => item.available && validCount(drafts[item.id].text, item) && !changed(item, drafts[item.id]));
  useEffect(() => {
    try {
      if (count.status !== "counting" || !Object.keys(drafts).length) sessionStorage.removeItem(slot);
      else sessionStorage.setItem(slot, JSON.stringify(drafts));
    } catch {
      // The live worksheet still keeps the drafts if the browser cannot persist them.
    }
  }, [drafts, slot, count.status]);

  const clear = (ids?: string[]) => setDrafts(old => {
    if (!ids) return {};
    const next = { ...old };
    for (const key of ids) delete next[key];
    return next;
  });
  const save = useMutation({
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      const updates = new Map<string, StockCountItem>();
      try {
        for (const item of edited) {
          const { text, revision, stockVersion, scannedCodes } = drafts[item.id];
          try {
            const saved = await api.stockCounts.updateItem(count.id, item.id, { revision, stockVersion, scannedCodes, countedQuantity: readQuantity(text)! });
            updates.set(item.id, saved);
          } catch (error) {
            if ((error instanceof ApiError && Object.keys(error.fields ?? {}).some(key => key.endsWith("scannedCodes"))) ||
              (error instanceof Error && error.message === "Scan changed")) {
              setDrafts(old => ({ ...old, [item.id]: { ...old[item.id], scanInvalid: true } }));
            }
            throw error;
          }
        }
      } finally {
        // If a later line fails, keep its draft and the unsubmitted lines. Never retry acknowledged ones.
        if (updates.size) {
          const items = count.items.map(row => updates.get(row.id) ?? row);
          onSaved({ ...count, items, countedLines: items.filter(i => i.countedQuantity != null).length });
          clear([...updates.keys()]);
        }
      }
    },
    onSuccess: () => toast.success(t("count.accepted")),
    onError: async reason => {
      if (reason instanceof ApiError && [409, 422].includes(reason.status)) await refresh().catch(() => undefined);
    },
  });
  return {
    drafts, valid, save, dirty: edited.length > 0, clear,
    update: (row: StockCountItem, text: string) => setDrafts(old => setCount(old, row, text)),
    scan: (row: StockCountItem, key: string, manual = false) => setDrafts(old =>
      manual ? setCount(old, row, old[row.id]?.text ?? "", key) : scanUnit(old, row, key)),
    conflicts: edited.some(row => changed(row, drafts[row.id])),
  };
}
