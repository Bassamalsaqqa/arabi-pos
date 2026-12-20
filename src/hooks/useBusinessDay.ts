import { useEffect, useState } from "react";
import { useStore } from "@/app/StoreProvider";
import { storeDay } from "@/utils/storeTime";

/** Refresh the calendar key on an overnight counter or a suspended tablet. */
export function useBusinessDay() {
  const { store } = useStore();
  const zone = store?.settings?.localization.timezone;
  const [day, setDay] = useState(() => storeDay(zone));
  useEffect(() => {
    const refresh = () => setDay(storeDay(zone));
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [zone]);
  return { zone, day };
}
