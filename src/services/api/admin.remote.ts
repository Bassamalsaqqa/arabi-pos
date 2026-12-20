import type { Store, Tenant, User } from "@/types";
import type { PlatformOverview, PlatformPolicy } from "@/types/platform";
import { clearAdminRequests, platformRead, platformWrite } from "./platformRequest";
import { authTokens } from "@/services/authTokens";
import { ApiError, apiRequest } from "@/services/http";
import {
  DuplicateCompanyCodeError,
  PLAN_LIMITS,
  ValidationError,
  type AdminUser,
  type CreateBranchPayload,
  type CreateTenantPayload,
  type TenantUsage,
  type UpdateTenantPatch,
} from "./admin";

interface AdminLoginResponse { token: string; admin: AdminUser }
interface TenantDetails { tenant: Tenant; stores: Store[]; users: User[] }

const tenantCache = new Map<string, Tenant>();

function translateAdminError(error: unknown): never {
  if (error instanceof ApiError && error.status === 422) {
    if (error.fields?.companyCode) throw new DuplicateCompanyCodeError();
    const field = Object.keys(error.fields ?? {})[0] ?? "request";
    throw new ValidationError(field);
  }
  throw error;
}

async function details(tenantId: string): Promise<TenantDetails> {
  const result = await apiRequest<TenantDetails>(`admin/tenants/${tenantId}`, { auth: "admin" });
  tenantCache.set(result.tenant.id, result.tenant);
  return result;
}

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
    return result.admin;
  },
  logout: async () => {
    try {
      if (authTokens.get("admin")) await apiRequest<void>("admin/auth/logout", { method: "POST", auth: "admin" });
    } finally {
      authTokens.clear("admin");
      clearAdminRequests();
      tenantCache.clear();
    }
    return { ok: true };
  },
  current: async () => {
    if (!authTokens.get("admin")) return null;
    try {
      return await apiRequest<AdminUser>("admin/auth/me", { auth: "admin" });
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        authTokens.clear("admin");
        return null;
      }
      throw error;
    }
  },
  listTenants: async () => {
    const tenants = await apiRequest<Tenant[]>("admin/tenants", { auth: "admin" });
    tenants.forEach((tenant) => tenantCache.set(tenant.id, tenant));
    return tenants;
  },
  setTenantStatus: async (id: string, status: Tenant["status"]) => {
    const tenant = await apiRequest<Tenant>(`admin/tenants/${id}`, {
      method: "PATCH", body: { status }, auth: "admin",
    });
    tenantCache.set(id, tenant);
    return tenant;
  },
  createTenant: async (payload: CreateTenantPayload) => {
    if (!payload.ownerPassword) throw new ValidationError("ownerPassword");
    try {
      const result = await apiRequest<{ tenant: Tenant; store: Store; owner: User }>("admin/tenants", {
        method: "POST", body: payload, auth: "admin",
      });
      tenantCache.set(result.tenant.id, result.tenant);
      return result;
    } catch (error) {
      return translateAdminError(error);
    }
  },
  updateTenant: async (id: string, patch: UpdateTenantPatch) => {
    try {
      const tenant = await apiRequest<Tenant>(`admin/tenants/${id}`, {
        method: "PATCH", body: patch, auth: "admin",
      });
      tenantCache.set(id, tenant);
      return tenant;
    } catch (error) {
      return translateAdminError(error);
    }
  },
  createTenantStore: async (tenantId: string, payload: CreateBranchPayload) => {
    try {
      return await apiRequest<Store>(`admin/tenants/${tenantId}/stores`, {
        method: "POST", body: payload, auth: "admin",
      });
    } catch (error) {
      return translateAdminError(error);
    }
  },
  listTenantStores: async (tenantId: string) => (await details(tenantId)).stores,
  listTenantUsers: async (tenantId: string) => (await details(tenantId)).users,
  listTenantBranchStats: async (tenantId: string) => (await details(tenantId)).stores.map((store) => ({
    store, productsCount: 0, ordersCount: 0,
    usersCount: 0,
  })),
  getTenantUsage: (tenantId: string): TenantUsage => {
    const tenant = tenantCache.get(tenantId);
    const limits = PLAN_LIMITS[tenant?.plan ?? "trial"];
    const branches = tenant?.storesCount ?? 0;
    const users = tenant?.usersCount ?? 0;
    return { branches, users, exceedsBranches: branches > limits.branches, exceedsUsers: users > limits.users };
  },
  getPlanLimits: (plan: Tenant["plan"]) => PLAN_LIMITS[plan],
  getTenantDetails: async (id: string) => {
    const result = await details(id);
    return { tenant: result.tenant, branches: result.stores.length, users: result.users.length, limits: PLAN_LIMITS[result.tenant.plan] };
  },
};
