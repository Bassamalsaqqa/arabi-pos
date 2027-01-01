import type { SubscriptionAccess } from "@/types";
import { runtimeConfig } from "@/config/env";
import { authTokens, type AuthScope } from "@/services/authTokens";
import { remoteWritesAllowed, reportApiReachability } from "@/services/networkStatus";

export interface ApiErrorBody {
  error?: {
    code?: string;
    access?: SubscriptionAccess;
    message?: string;
    fields?: Record<string, string[]>;
  };
  message?: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  auth?: AuthScope | false;
  csv?: boolean;
  keepEnvelope?: boolean;
}

function requestUrl(path: string) {
  return `${runtimeConfig.apiBaseUrl}/${path.replace(/^\//, "")}`;
}

async function parseResponse(response: Response) {
  if (response.status === 204) return undefined;
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new ApiError(response.status, "NON_JSON_RESPONSE", "The API returned a non-JSON response");
  }
  return response.json() as Promise<unknown>;
}

// Branch selection replaces the current session. A focus read can see the
// previous session expire while the successful response is still in transit.
let selectingBranch: Promise<unknown> | undefined;

export async function selectMerchantBranch<T>(select: () => Promise<T>): Promise<T> {
  if (selectingBranch) throw new Error("Branch selection in progress");
  try {
    const result = select();
    selectingBranch = result;
    return await result;
  } finally {
    selectingBranch = undefined;
  }
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (runtimeConfig.apiMode !== "remote") {
    throw new Error("apiRequest is only available when VITE_API_MODE=remote");
  }
  const method = (options.method ?? "GET").toUpperCase();
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && !remoteWritesAllowed()) {
    throw new ApiError(0, "API_UNAVAILABLE", "The API is offline. Changes are blocked until connectivity returns.");
  }

  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.auth) {
    const token = authTokens.get(options.auth);
    if (!token) throw new ApiError(401, "UNAUTHENTICATED", "Authentication is required");
    headers.set("Authorization", `Bearer ${token}`);
  }

  const { auth: _auth, body, csv, keepEnvelope, ...fetchOptions } = options;

  let response: Response;
  try {
    response = await fetch(requestUrl(path), {
      ...fetchOptions,
      headers,
      credentials: "include",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    reportApiReachability("online");
  } catch (error) {
    if (options.signal?.aborted) throw error;
    reportApiReachability("offline");
    throw new ApiError(0, "API_UNAVAILABLE", "The API could not be reached. Changes remain blocked.");
  }
  if (csv && response.ok && response.headers.get("Content-Type")?.startsWith("text/csv")) {
    const name = response.headers.get("Content-Disposition")?.match(/filename="?([\w.-]+\.csv)"?/i)?.[1];
    return { filename: name ?? "export.csv", content: await response.blob() } as T;
  }
  const payload = await parseResponse(response);
  const reason = (payload as ApiErrorBody | null)?.error?.code;
  if (response.status === 401 && method === "GET" && options.auth === "merchant" && selectingBranch) {
    // Always reject the read. Only expire the session if it still owns this
    // request after selection settles. Never retry reads on a different branch.
    await selectingBranch.catch(() => undefined);
  }
  const revoked = response.status === 403 && ["tenant_suspended", "account_inactive", "role_changed"].includes(reason ?? "");
  if ((response.status === 401 || revoked) && options.auth && headers.get("Authorization") === "Bearer " + authTokens.get(options.auth)) {
    authTokens.clear(options.auth);
    window.dispatchEvent(new Event("pos:" + options.auth + "-expired"));
  }
  if (!response.ok) {
    const body = (payload || {}) as ApiErrorBody;
    if (reason === "subscription_restricted" && options.auth === "merchant" && body.error?.access?.mode === "restricted"
      && headers.get("Authorization") === "Bearer " + authTokens.get("merchant")) {
      window.dispatchEvent(new CustomEvent("pos:subscription", { detail: body.error.access }));
    }
    throw new ApiError(
      response.status,
      body.error?.code || "API_ERROR",
      body.error?.message || body.message || `Request failed with status ${response.status}`,
      body.error?.fields,
    );
  }

  if (keepEnvelope) return payload as T;
  const envelope = payload as { data?: T } | T;
  if (envelope && typeof envelope === "object" && "data" in envelope) {
    return (envelope as { data: T }).data;
  }
  return envelope as T;
}
