import type { AuthSession } from "@/types";

let scope = "anonymous";

export function setPreferenceScope(session: AuthSession | null): void {
  scope = session?.user && session.selectedStore
    ? `${session.tenant.id}:${session.selectedStore.id}:${session.user.id}`
    : "anonymous";
}

export function scopedPreferenceKey(base: string): string {
  return `${base}:${scope}`;
}
