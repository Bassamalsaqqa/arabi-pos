import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useLedger } from "@/hooks/useLedger";
import { useI18n } from "@/i18n/I18nProvider";
import { ApiError } from "@/services/http";
import { documentScope } from "@/services/preferences";

type Attempt<T> = { key: string; body: T } | "unavailable" | null;

export function useLedgerEntry<T>(read: () => Attempt<T>, onClose: () => void, restore: (body: T) => void) {
  const { t } = useI18n();
  const { refresh, explain } = useLedger();
  const network = useNetworkStatus();
  const [scope] = useState(documentScope);
  const [attempt, setAttempt] = useState(read);
  const saved = attempt === "unavailable" ? null : attempt;
  const submitting = useRef(false);
  const save = useMutation({
    retry: false,
    mutationFn: async (post: () => Promise<unknown>) => {
      if (network.status === "offline") await network.retry();
      if (scope !== documentScope()) throw new Error("Session changed");
      return post();
    },
    onSuccess: () => { void refresh(); onClose(); },
    onError: error => {
      void refresh();
      if (scope !== documentScope()) return onClose();
      const current = read();
      // A different tab may have confirmed this retry. Never turn it into a new draft.
      if (saved && !current && !(error instanceof ApiError && error.status === 422)) return onClose();
      setAttempt(current);
      if (current && current !== "unavailable") restore(current.body);
    },
    onSettled: () => { submitting.current = false; },
  });
  const submit = (post: () => Promise<unknown>) => {
    if (submitting.current || attempt === "unavailable") return;
    submitting.current = true;
    save.mutate(post);
  };
  const message = attempt === "unavailable" ? t("ledger.entryUnavailable")
    : saved ? t("ledger.entryPending") : save.error ? explain(save.error) : undefined;
  return { submit, saved, locked: !!attempt, message, isPending: save.isPending, error: save.error };
}
