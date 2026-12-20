import { authTokens } from "@/services/authTokens";
import { ApiError, apiRequest } from "@/services/http";
import { createClientId } from "@/utils/runtime";

const attempts = new Map<string, string>();
const active = new Map<string, Promise<unknown>>();

export function clearAdminRequests() {
  attempts.clear();
  active.clear();
}

export function platformRead<T>(path: string) {
  return apiRequest<T>("admin/" + path, { auth: "admin", cache: "no-store" });
}

/** Share an in-flight write and retry an interrupted response with the original key.
 * Keep no credentials or request fingerprints in browser storage. */
export async function platformWrite<T>(path: string, body: object, method: "POST" | "PATCH" = "POST"): Promise<T> {
  const session = authTokens.get("admin");
  const bytes = new TextEncoder().encode(JSON.stringify([session?.split("|")[0], path, method, body]));
  const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).join(".");
  if (!session || authTokens.get("admin") !== session) throw new Error("Signed out");
  const pending = active.get(fingerprint);
  if (pending) return pending as Promise<T>;
  const key = attempts.get(fingerprint) ?? createClientId();
  attempts.set(fingerprint, key);
  const write = apiRequest<T>("admin/" + path, {
    method, body, auth: "admin", headers: { "Idempotency-Key": key },
  }).then(result => {
    attempts.delete(fingerprint);
    return result;
  }).catch(cause => {
    if (cause instanceof ApiError && [403, 404, 422].includes(cause.status)) attempts.delete(fingerprint);
    throw cause;
  }).finally(() => active.delete(fingerprint));
  active.set(fingerprint, write);
  return write;
}
