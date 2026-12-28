import { postSaved, reserveDocument } from "./documentPost";
import { ApiError } from "./http";
import { remoteWritesAllowed } from "./networkStatus";
import { documentScope } from "./preferences";

export type Pending<B> = { key: string; body: B };
const slotFor = (path: string) => "pos.unconfirmed." + documentScope() + "." + path;

/** Keep one exact, unresolved write per document, operator and register.
 * Only pass the fields needed to retry. Never store a token or approval.
 */
export function pendingDocument<B extends object, R>(options: {
  path: (id: string) => string;
  valid: (body: B) => boolean;
  /** Exclude local draft metadata from the reservation and the request. */
  requestBody?: (body: B) => object;
  confirmed: (result: R, body: B, id: string, key: string) => boolean;
  requireExactRetry?: boolean;
  /** Even an initial reservation can be a pre-upgrade retry. Only release on a recognized domain rejection. */
  requireRejectionProof?: boolean;
  rejected: (error: ApiError) => boolean;
}) {
  function read(id: string): Pending<B> | "unavailable" | null {
    try {
      const raw = localStorage.getItem(slotFor(options.path(id)));
      if (raw === null) return null;
      const { key, body }: Pending<B> = JSON.parse(raw);
      return typeof key === "string" && key && body && options.valid(body) ? { key, body } : "unavailable";
    } catch { return "unavailable"; }
  }

  async function post(id: string, data: B, retryKey?: string, sameLogin = () => true) {
    const path = options.path(id);
    const slot = slotFor(path);
    const current = () => slot === slotFor(path) && sameLogin();
    const send = async () => {
      if (!remoteWritesAllowed()) throw new ApiError(0, "API_UNAVAILABLE", "Offline");
      const saved = read(id);
      if (saved === "unavailable" || saved?.key !== retryKey || !current()) throw new Error("Document changed");
      if (saved && options.requireExactRetry && JSON.stringify(data) !== JSON.stringify(saved.body)) throw new Error("Document changed");
      const body = saved?.body ?? data;
      if (!options.valid(body)) throw new Error("Invalid document");
      // Adopt a previous tab-local reservation on upgrade. Subsequent retries use the
      // shared record, even if the originating tab has since closed.
      const request = options.requestBody?.(body) ?? body;
      const attempt = saved ?? await reserveDocument(path, request);
      const raw = JSON.stringify({ key: attempt.key, body });
      if (!saved) {
        if (!current() || read(id)) throw new Error("Document changed");
        localStorage.setItem(slot, raw);
        if ("finish" in attempt) attempt.finish();
      }
      if (localStorage.getItem(slot) !== raw) throw new Error("Unconfirmed document changed");
      const finish = () => {
        if (localStorage.getItem(slot) === raw) localStorage.removeItem(slot);
      };
      try {
        const result = await postSaved<R>(path, request, attempt.key);
        if (!result || (options.requireExactRetry && !current()) || !options.confirmed(result, body, id, attempt.key)) {
          throw new Error("Unconfirmed document");
        }
        finish();
        return result;
      } catch (error) {
        // A later access error cannot disprove an earlier committed write.
        if (error instanceof ApiError && !error.fields?.idempotencyKey && error.code !== "NON_JSON_RESPONSE"
          && (!options.requireExactRetry || current())) {
          const adopted = options.requireExactRetry && "reused" in attempt && attempt.reused;
          const initialRejection = !options.requireRejectionProof && !saved && !adopted
            && [400, 401, 403, 404, 409, 422, 429].includes(error.status);
          const validation = error.code === "validation_failed" && (error.status === 422 || (options.requireRejectionProof && error.status === 409));
          if (initialRejection || (validation && options.rejected(error))) finish();
        }
        throw error;
      }
    };
    return navigator.locks ? navigator.locks.request(slot, { ifAvailable: true }, lock => {
      if (!lock) throw new Error("Document in use");
      return send();
    }) : send();
  }

  return { read, post };
}
