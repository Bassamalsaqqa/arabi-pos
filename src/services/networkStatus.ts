export type ApiReachability = "checking" | "online" | "offline";

let status: ApiReachability = "checking";
const listeners = new Set<(value: ApiReachability) => void>();

export function getApiReachability(): ApiReachability {
  return status;
}

export function reportApiReachability(value: ApiReachability): void {
  if (status === value) return;
  status = value;
  listeners.forEach((listener) => listener(value));
}

export function subscribeApiReachability(listener: (value: ApiReachability) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function remoteWritesAllowed(): boolean {
  return (typeof navigator === "undefined" || navigator.onLine) && status !== "offline";
}
