import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { ApiError } from "@/services/http";
import type { Pending } from "@/services/pendingDocument";
import { documentScope } from "@/services/preferences";
import type { PurchaseOrder } from "@/types";

export function usePurchaseSave<B extends object>(
  id: string, draft: B, initial: Pending<B> | undefined,
  read: (id: string) => Pending<B> | "unavailable" | null,
  post: (id: string, data: B, key?: string) => Promise<PurchaseOrder>,
  onSaved: (value: PurchaseOrder) => void,
) {
  const network = useNetworkStatus();
  const [scope] = useState(documentScope);
  const [saved, setSaved] = useState(initial);
  const [unavailable, setUnavailable] = useState(false);
  const save = useMutation({
    retry: false,
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      if (scope !== documentScope() || unavailable) throw new Error("Document changed");
      const body = saved?.body ?? draft;
      try {
        return await post(id, body, saved?.key);
      } catch (error) {
        if (scope !== documentScope()) throw error;
        const pending = read(id);
        // Another tab may have resolved or replaced the reservation. Never turn
        // an old retry button into a new submission or adopt another draft.
        if (pending === "unavailable" || (pending && ((saved && saved.key !== pending.key)
          || JSON.stringify(body) !== JSON.stringify(pending.body)))) {
          setUnavailable(true);
        } else if (pending) {
          setSaved(pending);
        } else if (saved && !(error instanceof ApiError && error.code === "validation_failed"
          && !error.fields?.idempotencyKey && [409, 422].includes(error.status))) {
          setUnavailable(true);
        } else {
          setSaved(undefined);
        }
        throw error;
      }
    },
    onSuccess: value => { if (scope === documentScope()) onSaved(value); },
  });
  const stale = save.error instanceof ApiError && !!save.error.fields?.expectedRevision;
  return { ...save, saved, unavailable, stale, retryOnly: !!saved, locked: save.isPending || !!saved || unavailable || stale };
}
