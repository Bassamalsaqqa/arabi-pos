import { useMutation } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";

/** A deliberate retry can recover immediately after a missed acknowledgement. */
export function useDocumentSave<T>(submit: () => Promise<T>, onSuccess: (value: T) => void) {
  const network = useNetworkStatus();
  return useMutation({
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      return submit();
    },
    onSuccess,
  });
}
