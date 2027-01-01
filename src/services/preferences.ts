import type { AuthSession } from "@/types";

let owner: Readonly<{ tenantId: string; storeId: string; userId: string }> | undefined;
let register: string | undefined;
const scope = () => owner ? `${owner.tenantId}:${owner.storeId}:${owner.userId}` : "anonymous";

export const documentRegister = () => register;
export const documentOwner = () => owner;
export const documentScope = () => scope() + ":" + (register ?? "shared");

export function setPreferenceScope(session: AuthSession | null): void {
  register = session?.register?.id;
  owner = session?.user && session.selectedStore
    ? { tenantId: session.tenant.id, storeId: session.selectedStore.id, userId: session.user.id }
    : undefined;
}

export function scopedPreferenceKey(base: string): string {
  return `${base}:${scope()}`;
}
