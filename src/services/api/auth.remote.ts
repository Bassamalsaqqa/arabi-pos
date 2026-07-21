import type { AuthSession } from "@/types";
import { authTokens } from "@/services/authTokens";
import { ApiError, apiRequest } from "@/services/http";
import { InvalidCredentialsError, TenantSuspendedError } from "./auth";
import { SESSION_KEYS } from "./_utils";

type LoginResponse = AuthSession & { token: string };

function localStorageOrNull(): Storage | null {
  return typeof window === "undefined" ? null : window.localStorage;
}

function normalizeError(error: unknown): never {
  if (error instanceof ApiError && error.code === "tenant_suspended") throw new TenantSuspendedError();
  if (error instanceof ApiError && [401, 422].includes(error.status)) throw new InvalidCredentialsError();
  throw error;
}

export const remoteAuthApi = {
  login: async (companyCode: string, username: string, password: string, rememberCompany?: boolean) => {
    try {
      const response = await apiRequest<LoginResponse>("auth/login", {
        method: "POST", body: { companyCode, username, password }, auth: false,
      });
      authTokens.set("merchant", response.token);
      const storage = localStorageOrNull();
      if (rememberCompany) storage?.setItem(SESSION_KEYS.rememberedCompany, companyCode.trim().toLowerCase());
      else storage?.removeItem(SESSION_KEYS.rememberedCompany);
      const { token: _token, ...session } = response;
      return session;
    } catch (error) {
      return normalizeError(error);
    }
  },
  logout: async () => {
    try {
      if (authTokens.get("merchant")) await apiRequest<void>("auth/logout", { method: "POST", auth: "merchant" });
    } finally {
      authTokens.clear("merchant");
    }
    return { ok: true };
  },
  current: async () => {
    if (!authTokens.get("merchant")) return null;
    try {
      return await apiRequest<AuthSession>("auth/me", { auth: "merchant" });
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        authTokens.clear("merchant");
        return null;
      }
      throw error;
    }
  },
  selectStore: (storeId: string) => apiRequest<AuthSession>("auth/select-store", {
    method: "POST", body: { storeId }, auth: "merchant",
  }),
  listMyStores: () => apiRequest<AuthSession["stores"]>("auth/stores", { auth: "merchant" }),
  rememberedCompanyCode: (): string | null => localStorageOrNull()?.getItem(SESSION_KEYS.rememberedCompany) ?? null,
};
