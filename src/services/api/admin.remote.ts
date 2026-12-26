import type { Tenant } from "@/types";
import type {
  AdminUser, CompanyChanges, CompanyDetails, CompanyInput, CompanySetup,
  PlatformOverview, PlatformPolicy, ResetOwner,
} from "@/types/platform";
import { clearAdminRequests, platformRead, platformWrite } from "./platformRequest";
import { createTenantStore, pendingTenantStore, setBranchActor } from "./branchCreation.remote";
import { authTokens } from "@/services/authTokens";
import { ApiError, apiRequest } from "@/services/http";

interface AdminLoginResponse { token: string; admin: AdminUser }

export const remoteAdminApi = {
  overview: () => platformRead<PlatformOverview>("overview"),
  getSecuritySettings: () => platformRead<PlatformPolicy>("settings/security"),
  updateSecuritySettings: (settings: PlatformPolicy) => platformWrite<PlatformPolicy>("settings/security", settings, "PATCH"),
  login: async (email: string, password: string) => {
    const result = await apiRequest<AdminLoginResponse>("admin/auth/login", {
      method: "POST", body: { email, password }, auth: false,
    });
    if (!result.token || !result.admin?.id) throw new Error("Invalid admin response");
    clearAdminRequests();
    authTokens.set("admin", result.token);
    setBranchActor(result.admin.id);
    return result.admin;
  },
  logout: async () => {
    try {
      if (authTokens.get("admin")) await apiRequest<void>("admin/auth/logout", { method: "POST", auth: "admin" });
    } finally {
      authTokens.clear("admin");
      setBranchActor();
      clearAdminRequests();
    }
    return { ok: true };
  },
  current: async () => {
    const token = authTokens.get("admin");
    if (!token) return null;
    try {
      const admin = await apiRequest<AdminUser>("admin/auth/me", { auth: "admin" });
      if (authTokens.get("admin") === token) setBranchActor(admin.id);
      return admin;
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        if (authTokens.get("admin") === token) authTokens.clear("admin");
        return null;
      }
      throw error;
    }
  },
  listTenants: () => platformRead<Tenant[]>("tenants"),
  company: (id: string) => platformRead<CompanyDetails>("tenants/" + id),
  createTenant: (payload: CompanyInput) => platformWrite<CompanySetup>("tenants", payload),
  updateTenant: (id: string, patch: CompanyChanges) => platformWrite<Tenant>("tenants/" + id, patch, "PATCH"),
  pendingTenantStore,
  createTenantStore,
  resetOwner: (id: string, user: string, data: ResetOwner) =>
    platformWrite<{ id: string }>("tenants/" + id + "/owners/" + user + "/reset", data),
};
