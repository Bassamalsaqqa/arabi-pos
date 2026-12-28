import { hasAbility } from "@/app/abilities";
import { ApiError } from "@/services/http";
import { abilitiesFor } from "./auth";
import { getCurrentStore, getCurrentTenantId, getCurrentUser, SESSION_KEYS } from "./_utils";

// Read the current branch role on every call, including retries after a staff switch.
export function catalogAccess(required?: "catalog.write" | "inventory.adjust") {
  const user = getCurrentUser();
  const store = getCurrentStore();
  const tenantId = getCurrentTenantId();
  const branches = user?.storeIds?.length ? user.storeIds : [user?.storeId];
  if (!user?.active || !store || store.id !== localStorage.getItem(SESSION_KEYS.store) ||
    store.tenantId !== user.tenantId || (tenantId !== null && tenantId !== user.tenantId) || !branches.includes(store.id)) {
    throw new ApiError(403, "forbidden", "Catalog access denied");
  }
  const abilities = abilitiesFor(user.role);
  if (!hasAbility(abilities, required)) throw new ApiError(403, "forbidden", "Catalog access denied");
  return { storeId: store.id, canEdit: hasAbility(abilities, "catalog.write") };
}
