import type { Store } from "@/types";
import type { BranchInput } from "@/types/platform";
import { authTokens } from "@/services/authTokens";
import { ApiError, apiRequest } from "@/services/http";
import { remoteWritesAllowed } from "@/services/networkStatus";
import { createClientId } from "@/utils/runtime";

type Attempt = { key: string; body: BranchInput };
const record = () => authTokens.get("admin")?.match(/^(\d+)\|/)?.[1];
let actor: { id: string; record: string } | undefined;

// A new login by the same administrator can recover the same command. Never
// persist a session identifier or derive the administrator from a form field.
export function setBranchActor(id?: string) {
  const session = record();
  actor = id && session ? { id, record: session } : undefined;
}

function slotFor(id: string) {
  if (!id || !actor || actor.record !== record()) throw new Error("Administrator changed");
  return "pos.unconfirmed.admin." + actor.id + ".tenants." + id + ".stores";
}

// CompanyInput also extends BranchInput and contains credentials. Project both
// outgoing and recovered data onto the fields accepted by createStore.
function command({ name, nameAr, businessType, address, phone, preset }: BranchInput): BranchInput {
  if (typeof name !== "string" || !name.trim()
    || [nameAr, businessType, address, phone].some(value => value !== undefined && typeof value !== "string")
    || (preset !== undefined && !["blank", "market", "cafe", "bakery"].includes(preset))) throw new Error("Invalid branch");
  return { name, nameAr, businessType, address, phone, preset };
}

export function pendingTenantStore(id: string): Attempt | "unavailable" | null {
  try {
    const raw = localStorage.getItem(slotFor(id));
    if (raw === null) return null;
    const { key, body }: Attempt = JSON.parse(raw);
    if (typeof key !== "string" || !/^[a-zA-Z0-9-]{1,100}$/.test(key)) return "unavailable";
    const saved = { key, body: command(body) };
    return JSON.stringify(saved) === raw ? saved : "unavailable";
  } catch { return "unavailable"; }
}

type BranchResponse = Store & { creationKey?: unknown };
const branchUlid = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/i;

function confirmedStore(response: BranchResponse, tenantId: string, { key, body }: Attempt): Store {
  const fields = ["name", "nameAr", "address", "phone", "businessType"] as const;
  if (typeof response?.id !== "string" || !response.id.trim() || response.tenantId !== tenantId
    || typeof response.name !== "string" || !response.name.trim()
    || fields.some(field => response[field] != null && typeof response[field] !== "string")) {
    throw new Error("Unconfirmed branch");
  }

  // Only older servers lack a receipt. Never fall back to matching details on a wrong key.
  const { creationKey, ...store } = response;
  if ("creationKey" in response) {
    if (creationKey !== key || !branchUlid.test(store.id)
      || typeof store.currency !== "string" || !store.currency.trim()) throw new Error("Unconfirmed branch");
  } else if (fields.some(field => (store[field] ?? "") !== (body[field]?.trim() ?? ""))) {
    throw new Error("Unconfirmed branch");
  }
  return store;
}

export async function createTenantStore(id: string, input: BranchInput, retryKey?: string) {
  const slot = slotFor(id);
  const send = async () => {
    if (!remoteWritesAllowed()) throw new ApiError(0, "API_UNAVAILABLE", "Offline");
    const saved = pendingTenantStore(id);
    if (saved === "unavailable" || saved?.key !== retryKey || slot !== slotFor(id)) throw new Error("Branch request changed");
    const { key, body } = saved ?? { key: createClientId(), body: command(input) };
    const raw = JSON.stringify({ key, body });
    if (!saved) {
      try { localStorage.setItem(slot, raw); }
      catch { throw new ApiError(0, "BRANCH_STORAGE", "Cannot store branch request"); }
    }
    if (localStorage.getItem(slot) !== raw) throw new Error("Branch request changed");
    const finish = () => {
      if (localStorage.getItem(slot) === raw) localStorage.removeItem(slot);
    };
    try {
      const response = await apiRequest<BranchResponse>("admin/tenants/" + id + "/stores", {
        method: "POST", auth: "admin", body, headers: { "Idempotency-Key": key },
      });
      const store = confirmedStore(response, id, { key, body });
      finish();
      return store;
    } catch (error) {
      // Laravel checks the key before validating the branch. A later access
      // failure or a key conflict cannot rule out a previously committed save.
      if (error instanceof ApiError && !error.fields?.idempotencyKey && error.code !== "NON_JSON_RESPONSE"
        && ((!saved && [400, 401, 403, 404, 409, 422, 429].includes(error.status))
          || (error.status === 422 && error.code === "validation_failed"
            && Object.keys(error.fields ?? {}).some(field => field === "owner" || Object.keys(body).includes(field))))) finish();
      throw error;
    }
  };
  return navigator.locks ? navigator.locks.request(slot, { ifAvailable: true }, lock => {
    if (!lock) throw new Error("Branch request in use");
    return send();
  }) : send();
}
