export type AuthScope = "merchant" | "admin";

const TOKEN_KEYS: Record<AuthScope, string> = {
  merchant: "pos.remote.merchant-token",
  admin: "pos.remote.admin-token",
};

function storage(): Storage | null {
  return typeof window === "undefined" ? null : window.sessionStorage;
}

export const authTokens = {
  get: (scope: AuthScope): string | null => storage()?.getItem(TOKEN_KEYS[scope]) ?? null,
  set: (scope: AuthScope, token: string): void => storage()?.setItem(TOKEN_KEYS[scope], token),
  clear: (scope: AuthScope): void => storage()?.removeItem(TOKEN_KEYS[scope]),
};
