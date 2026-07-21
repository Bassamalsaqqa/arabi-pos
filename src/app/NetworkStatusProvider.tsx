import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { runtimeConfig } from "@/config/env";
import { getApiReachability, reportApiReachability, subscribeApiReachability, type ApiReachability } from "@/services/networkStatus";

interface NetworkStatusValue {
  status: ApiReachability;
  retry: () => Promise<void>;
}

const NetworkStatusContext = createContext<NetworkStatusValue | null>(null);

async function probe(): Promise<void> {
  if (runtimeConfig.apiMode !== "remote") {
    reportApiReachability("online");
    return;
  }
  if (!navigator.onLine) {
    reportApiReachability("offline");
    return;
  }
  if (getApiReachability() !== "offline") reportApiReachability("checking");
  try {
    const response = await fetch(`${runtimeConfig.apiBaseUrl}/health`, { headers: { Accept: "application/json" }, cache: "no-store" });
    reportApiReachability(response.ok ? "online" : "offline");
  } catch {
    reportApiReachability("offline");
  }
}

export function NetworkStatusProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ApiReachability>(getApiReachability());

  useEffect(() => {
    const unsubscribe = subscribeApiReachability(setStatus);
    const online = () => void probe();
    const offline = () => reportApiReachability("offline");
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    void probe();
    const timer = window.setInterval(() => void probe(), 30_000);
    return () => {
      unsubscribe();
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.clearInterval(timer);
    };
  }, []);

  const value = useMemo(() => ({ status, retry: probe }), [status]);
  return <NetworkStatusContext.Provider value={value}>{children}</NetworkStatusContext.Provider>;
}

export function useNetworkStatus(): NetworkStatusValue {
  const context = useContext(NetworkStatusContext);
  if (!context) throw new Error("useNetworkStatus must be used within NetworkStatusProvider");
  return context;
}
