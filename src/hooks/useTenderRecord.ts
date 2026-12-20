import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { runtimeConfig } from "@/config/env";
import { useI18n } from "@/i18n/I18nProvider";
import { readTender, tenderSnapshot, tenderWriter, type TenderDraft } from "@/services/savedTender";
import { openTender } from "@/services/tenderLock";
import { branchTickets, ticketScope } from "@/services/ticketStorage";

function watch(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener("pos:payment-access", listener);
  window.addEventListener("pageshow", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("pos:payment-access", listener);
    window.removeEventListener("pageshow", listener);
  };
}

export function useSavedTender() {
  const { selectedStore, register, user } = useAuth();
  const scope = selectedStore && user && ticketScope(selectedStore.id, user.id, register?.id);
  const snapshot = useSyncExternalStore(watch, () => {
    try { return scope ? tenderSnapshot(scope) : null; }
    catch { return "unavailable"; }
  });
  return useMemo(() => {
    try { return { scope, record: scope && snapshot ? readTender(scope, snapshot) : null, failed: false }; }
    catch { return { scope, record: null, failed: true }; }
  }, [scope, snapshot]);
}

/** Hold the customer's or receipt's payment dialog across employees using this browser. */
export function useTenderWriter(subjectId?: string) {
  const { selectedStore, register, user } = useAuth();
  const storeId = selectedStore?.id;
  const userId = user?.id;
  const { t } = useI18n();
  const [ready, setReady] = useState<boolean>();
  const writer = useMemo(() => storeId && userId && runtimeConfig.apiMode === "remote"
    ? tenderWriter(storeId, userId, register?.id) : undefined, [storeId, userId, register?.id]);
  useEffect(() => {
    if (!subjectId || !storeId) return;
    setReady(undefined);
    return openTender(branchTickets(storeId) + "payment." + subjectId, subjectId, acquired => {
      setReady(acquired && !writer?.occupied(subjectId));
    }, writer?.scope);
  }, [storeId, subjectId, writer]);
  const save = (draft: TenderDraft, submitted = false) => {
    if (!writer) return;
    try {
      if (!ready || draft.subjectId !== subjectId) throw new Error("Payment unavailable");
      return writer.save(draft, submitted);
    } catch (cause) {
      toast.error(t("tender.cannotSave"));
      throw cause;
    }
  };
  return {
    key: writer?.key,
    ready: subjectId ? ready : true,
    checkpoint(draft: TenderDraft) {
      try { save(draft); return true; } catch { return false; }
    },
    submit: (draft: TenderDraft) => save(draft, true),
    rejectReversal: () => writer?.rejectReversal(),
    finish: () => writer?.finish(),
  };
}
