import { useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { ApiError } from "@/services/http";
import { runtimeConfig } from "@/config/env";

/** A reconnect can refetch the document between a lost response and a deliberate retry. */
export function useDocumentSave<T>(submit: () => Promise<T>, onSuccess: (value: T) => void, retrySource: "memory" | "checkpoint" = "memory") {
  const network = useNetworkStatus();
  const retry = useRef<() => Promise<T>>();
  const save = useMutation({
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      const request = retry.current ?? submit;
      try {
        const value = await request();
        retry.current = undefined;
        return value;
      } catch (error) {
        const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
        // Durable forms freeze the exact command only after reserving it. Earlier failures must revalidate.
        retry.current = retrySource === "memory" && runtimeConfig.apiMode === "remote" && !rejected ? request : undefined;
        throw error;
      }
    },
    onSuccess,
  });
  return { ...save, locked: save.isPending || !!retry.current, retryOnly: !!retry.current };
}
