import type { AuthSession } from "@/types";

let scope = "anonymous";
let register: string | undefined;

export const documentScope = () => scope + ":" + (register ?? "shared");

export function setPreferenceScope(session: AuthSession | null): void {
  register = session?.register?.id;
  scope = session?.user && session.selectedStore
    ? `${session.tenant.id}:${session.selectedStore.id}:${session.user.id}`
    : "anonymous";
}

export function scopedPreferenceKey(base: string): string {
  return `${base}:${scope}`;
}
