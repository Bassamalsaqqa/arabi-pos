import { createClientId } from "@/utils/runtime";
import { apiRequest } from "./http";
import { documentScope } from "./preferences";

const pending = new Map<string, Promise<unknown>>();

export async function reserveDocument(path: string, body: object, method: "POST" | "PATCH" = "POST") {
  const scope = documentScope();
  const fingerprint = JSON.stringify(method === "POST" ? [scope, path, body] : [scope, method, path, body]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
  if (scope !== documentScope()) throw new Error("Session changed");
  const slot = "pos.post." + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
  const key = sessionStorage.getItem(slot) ?? createClientId();
  sessionStorage.setItem(slot, key);
  return {
    key,
    finish: () => { if (sessionStorage.getItem(slot) === key) sessionStorage.removeItem(slot); },
  };
}

export function postSaved<T>(path: string, body: object, key?: string, approvalToken?: string): Promise<T> {
  return key ? apiRequest<T>(path, {
    method: "POST", auth: "merchant", body,
    headers: { "Idempotency-Key": key, ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
  }) : postDocument<T>(path, body, approvalToken);
}

/** Only an opaque retry key and the digest of the exact command survive a reload. */
export function postDocument<T>(path: string, body: object, approvalToken?: string, method: "POST" | "PATCH" = "POST"): Promise<T> {
  const scope = documentScope();
  const fingerprint = JSON.stringify(method === "POST" ? [scope, path, body] : [scope, method, path, body]);
  const active = pending.get(fingerprint);
  if (active) return active as Promise<T>;

  const post = async () => {
    const { key, finish } = await reserveDocument(path, body, method);
    const result = await apiRequest<T>(path, {
      method, auth: "merchant", body,
      headers: { "Idempotency-Key": key, ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
    });
    finish();
    return result;
  };
  const operation = post().finally(() => pending.delete(fingerprint));
  pending.set(fingerprint, operation);
  return operation;
}
