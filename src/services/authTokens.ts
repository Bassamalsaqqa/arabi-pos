export type AuthScope = "merchant" | "admin";

const key = (scope: AuthScope) => "pos.remote." + scope + "-token";
const signalKey = (scope: AuthScope) => "pos.remote." + scope + "-change";
const read = (scope: AuthScope) => typeof window === "undefined" ? null : sessionStorage.getItem(key(scope));

// Only the numeric Sanctum record ID may cross tabs. The credential stays in session storage.
const record = (scope: AuthScope) => read(scope)?.match(/^(\d+)\|/)?.[1];
function signal(scope: AuthScope, action: "expire" | "refresh") {
  const id = record(scope);
  if (!id) return;
  try {
    localStorage.setItem(signalKey(scope), [id, action, Date.now()].join("."));
    localStorage.removeItem(signalKey(scope));
  } catch {
    // Private browsing can disable cross-tab storage. Focus and authenticated requests still recheck access.
  }
}

export const authTokens = {
  get: read,
  set(scope: AuthScope, token: string) {
    if (typeof window === "undefined") return;
    if (token !== read(scope)) signal(scope, "expire");
    sessionStorage.setItem(key(scope), token);
  },
  clear(scope: AuthScope) {
    if (typeof window === "undefined") return;
    signal(scope, "expire");
    sessionStorage.removeItem(key(scope));
  },
  refreshPeers: (scope: AuthScope) => signal(scope, "refresh"),

  listen(scope: AuthScope, refresh?: () => void) {
    const changed = (event: StorageEvent) => {
      if (event.key !== signalKey(scope) || !event.newValue) return;
      const [id, action] = event.newValue.split(".");
      if (id !== record(scope)) return;
      if (action === "refresh") refresh?.();
      if (action === "expire") {
        sessionStorage.removeItem(key(scope));
        window.dispatchEvent(new Event("pos:" + scope + "-expired"));
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  },
};
