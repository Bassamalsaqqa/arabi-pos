import { useSyncExternalStore } from "react";
import { useStore } from "@/app/StoreProvider";
import { defaultTimeZone, storeDay } from "@/utils/storeTime";

function watchDay(refresh: () => void) {
  // Align checks with the minute boundary so midnight doesn't depend on mount time.
  let timer: number;
  function schedule() {
    timer = window.setTimeout(() => {
      schedule();
      refresh();
    }, 60_000 - Date.now() % 60_000);
  }
  schedule();
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}

/** Read the current zone synchronously. An empty key means the store is still loading. */
export function useBusinessDay() {
  const { store } = useStore();
  const zone = store ? store.settings?.localization.timezone ?? defaultTimeZone : undefined;
  const day = useSyncExternalStore(watchDay, () => store ? storeDay(zone) : "");
  return { zone, day };
}
