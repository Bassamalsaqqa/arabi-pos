import type { Store, Tenant, TenantBillingStatus, TenantPlan, TenantStatus, User, StoreBranchType } from "@/types";
import { categories, makeStore, openingMovements, orders, products, stockMovements, stores, tenants, users } from "./mockData";
import { mockOverview } from "./platformBilling";
import type { PlatformPolicy } from "@/types/platform";
import { ok, uid } from "./_utils";
import { buildPresetSeed, type StarterPreset } from "./_starterPresets";
import {
  appendAuditLog,
  createInitialSubscription,
  syncSubscriptionFromTenantStatus,
} from "./platformBilling";

export type { StarterPreset } from "./_starterPresets";
export { STARTER_PRESETS, inferPreset } from "./_starterPresets";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
}

const ADMIN_LS_KEY = "pos.admin";
let mockMinimumPasswordLength = 6;
let mockTrialDurationDays = 14;

export class DuplicateCompanyCodeError extends Error {
  constructor() { super("admin/duplicate-company-code"); this.name = "DuplicateCompanyCodeError"; }
}
export class ValidationError extends Error {
  constructor(public field: string) { super(`admin/validation:${field}`); this.name = "ValidationError"; }
}

export interface PlanLimits { branches: number; users: number }
export const PLAN_LIMITS: Record<TenantPlan, PlanLimits> = {
  trial: { branches: 1, users: 3 },
  basic: { branches: 1, users: 5 },
  pro:   { branches: 3, users: 20 },
};

export interface TenantUsage { branches: number; users: number; exceedsBranches: boolean; exceedsUsers: boolean }

export interface CreateTenantPayload {
  name: string;
  nameAr?: string;
  companyCode: string;
  ownerName: string;
  ownerUsername: string;
  ownerEmail?: string;
  ownerPassword: string;
  plan?: TenantPlan;
  status?: TenantStatus;
  billingStatus?: TenantBillingStatus;
  branchName: string;
  branchNameAr?: string;
  branchType?: StoreBranchType;
  businessType?: string;
  city?: string;
  address?: string;
  phone?: string;
  preset?: StarterPreset;
}

export interface UpdateTenantPatch {
  name?: string;
  nameAr?: string;
  plan?: TenantPlan;
  status?: TenantStatus;
  billingStatus?: TenantBillingStatus;
  city?: string;
  ownerName?: string;
  ownerEmail?: string;
}

export interface CreateBranchPayload {
  name: string;
  nameAr?: string;
  branchType?: StoreBranchType;
  businessType?: string;
  address?: string;
  phone?: string;
  preset?: StarterPreset;
}

function requireField(value: string | undefined, field: string): string {
  const v = (value ?? "").trim();
  if (!v) throw new ValidationError(field);
  return v;
}

function recountTenant(tenantId: string) {
  const t = tenants.find((x) => x.id === tenantId);
  if (!t) return;
  t.storesCount = stores.filter((s) => s.tenantId === tenantId).length;
  t.usersCount = users.filter((u) => u.tenantId === tenantId).length;
}

let policyVersion = 1;
export const adminApi = {
  overview: mockOverview,
  getSecuritySettings: () => ok({ minimumPasswordLength: mockMinimumPasswordLength, trialDurationDays: mockTrialDurationDays, revision: String(policyVersion) }),
  updateSecuritySettings: async (settings: PlatformPolicy) => {
    if (settings.revision !== String(policyVersion)) throw new ValidationError("revision");
    policyVersion++;
    mockMinimumPasswordLength = Math.min(64, Math.max(6, Math.trunc(settings.minimumPasswordLength)));
    mockTrialDurationDays = Math.min(90, Math.max(1, Math.trunc(settings.trialDurationDays)));
    return ok({ minimumPasswordLength: mockMinimumPasswordLength, trialDurationDays: mockTrialDurationDays, revision: String(policyVersion) });
  },
  login: async (_email: string, _password: string) => {
    const u: AdminUser = { id: "admin_1", name: "Platform Admin", email: "admin@cashier.app" };
    localStorage.setItem(ADMIN_LS_KEY, JSON.stringify(u));
    return ok(u);
  },
  logout: async () => {
    localStorage.removeItem(ADMIN_LS_KEY);
    return ok({ ok: true });
  },
  current: () => {
    try {
      const raw = typeof window !== "undefined" ? localStorage.getItem(ADMIN_LS_KEY) : null;
      return ok<AdminUser | null>(raw ? (JSON.parse(raw) as AdminUser) : null);
    } catch {
      return ok<AdminUser | null>(null);
    }
  },
  listTenants: () => ok<Tenant[]>(tenants.map((t) => ({ ...t }))),
  setTenantStatus: (id: string, status: Tenant["status"]) => {
    const t = tenants.find((x) => x.id === id);
    if (t) {
      const previous = t.status;
      t.status = status;
      syncSubscriptionFromTenantStatus(id, status);
      if (previous !== status) {
        if (status === "suspended") {
          appendAuditLog({ action: "tenant.suspended", targetType: "tenant", targetId: id, message: `Tenant ${t.name} suspended` });
        } else if (status === "active" && previous === "suspended") {
          appendAuditLog({ action: "tenant.activated", targetType: "tenant", targetId: id, message: `Tenant ${t.name} activated` });
        }
      }
    }
    return ok(t ? { ...t } : null);
  },

  createTenant: async (payload: CreateTenantPayload) => {
    const name = requireField(payload.name, "name");
    const companyCode = requireField(payload.companyCode, "companyCode").toLowerCase();
    const ownerName = requireField(payload.ownerName, "ownerName");
    const ownerUsername = requireField(payload.ownerUsername, "ownerUsername").toLowerCase();
    const ownerPassword = requireField(payload.ownerPassword, "ownerPassword");
    const branchName = requireField(payload.branchName, "branchName");
    if (ownerPassword.length < mockMinimumPasswordLength) {
      throw new ValidationError("ownerPassword");
    }

    if (tenants.some((t) => (t.companyCode ?? "").toLowerCase() === companyCode)) {
      throw new DuplicateCompanyCodeError();
    }

    const tenantId = uid("t");
    const storeId = uid("s");

    const tenant: Tenant = {
      id: tenantId,
      companyCode,
      name,
      nameAr: payload.nameAr,
      ownerName,
      ownerEmail: payload.ownerEmail ?? "",
      city: payload.city ?? "",
      plan: payload.plan ?? "trial",
      status: payload.status ?? "trial",
      billingMode: "manual",
      billingStatus: payload.billingStatus ?? "ok",
      createdAt: new Date().toISOString(),

      storesCount: 1,
      usersCount: 1,
    };
    tenants.push(tenant);

    const store = makeStore(storeId, tenantId, branchName, {
      nameAr: payload.branchNameAr,
      branchType: payload.branchType ?? "main",
      businessType: payload.businessType ?? "",
      address: payload.address ?? payload.city ?? "",
      phone: payload.phone ?? "",
    });
    stores.push(store);

    const seed = buildPresetSeed(payload.preset ?? "blank", storeId);
    categories.push(...seed.categories);
    products.push(...seed.products);
    stockMovements.unshift(...openingMovements(seed.products));

    const owner: User = {
      id: uid("u"),
      tenantId,
      storeId,
      storeIds: [storeId],
      name: ownerName,
      username: ownerUsername,
      role: "owner",
      active: true,
      createdAt: new Date().toISOString(),
    };
    users.push(owner);

    createInitialSubscription(tenantId, tenant.plan, tenant.status);
    appendAuditLog({
      action: "tenant.created",
      targetType: "tenant",
      targetId: tenantId,
      message: `Tenant ${tenant.name} created (${tenant.plan})`,
    });

    return ok({ tenant: { ...tenant }, store: { ...store }, owner: { ...owner } });
  },

  updateTenant: async (id: string, patch: UpdateTenantPatch) => {
    const t = tenants.find((x) => x.id === id);
    if (!t) return ok<Tenant | null>(null);
    if (patch.name !== undefined) t.name = requireField(patch.name, "name");
    if (patch.nameAr !== undefined) t.nameAr = patch.nameAr;
    if (patch.plan !== undefined) t.plan = patch.plan;
    if (patch.status !== undefined) t.status = patch.status;
    if (patch.billingStatus !== undefined) t.billingStatus = patch.billingStatus;
    if (patch.city !== undefined) t.city = patch.city;
    if (patch.ownerName !== undefined) t.ownerName = patch.ownerName;
    if (patch.ownerEmail !== undefined) t.ownerEmail = patch.ownerEmail;
    return ok<Tenant>({ ...t });
  },

  createTenantStore: async (tenantId: string, payload: CreateBranchPayload) => {
    const tenant = tenants.find((t) => t.id === tenantId);
    if (!tenant) throw new ValidationError("tenantId");
    const name = requireField(payload.name, "name");
    const storeId = uid("s");
    const store = makeStore(storeId, tenantId, name, {
      nameAr: payload.nameAr,
      branchType: payload.branchType ?? "other",
      businessType: payload.businessType ?? "",
      address: payload.address ?? "",
      phone: payload.phone ?? "",
    });
    stores.push(store);
    const seed = buildPresetSeed(payload.preset ?? "blank", storeId);
    categories.push(...seed.categories);
    products.push(...seed.products);
    stockMovements.unshift(...openingMovements(seed.products));
    users.forEach((u) => {
      if (u.tenantId === tenantId && (u.role === "owner" || u.role === "manager")) {
        const ids = u.storeIds && u.storeIds.length > 0 ? u.storeIds : [u.storeId];
        if (!ids.includes(storeId)) u.storeIds = [...ids, storeId];
      }
    });
    recountTenant(tenantId);
    appendAuditLog({
      action: "branch.created",
      targetType: "branch",
      targetId: storeId,
      message: `Branch ${name} added to ${tenant.name}`,
    });
    return ok<Store>({ ...store });
  },

  listTenantStores: (tenantId: string) =>
    ok<Store[]>(stores.filter((s) => s.tenantId === tenantId).map((s) => ({ ...s }))),

  listTenantUsers: (tenantId: string) =>
    ok<User[]>(users.filter((u) => u.tenantId === tenantId).map((u) => ({ ...u }))),

  /** Lightweight per-branch stats for the admin tenant detail UI. */
  listTenantBranchStats: (tenantId: string) =>
    ok(
      stores
        .filter((s) => s.tenantId === tenantId)
        .map((s) => ({
          store: { ...s },
          productsCount: products.filter((p) => p.storeId === s.id).length,
          ordersCount: orders.filter((o) => o.storeId === s.id).length,
          usersCount: users.filter(
            (u) => u.tenantId === tenantId && (u.storeIds ?? [u.storeId]).includes(s.id),
          ).length,
        })),
    ),

  getTenantUsage: (tenantId: string): TenantUsage => {
    const tenant = tenants.find((t) => t.id === tenantId);
    const limits = tenant ? PLAN_LIMITS[tenant.plan] : PLAN_LIMITS.trial;
    const branches = stores.filter((s) => s.tenantId === tenantId).length;
    const userCount = users.filter((u) => u.tenantId === tenantId).length;
    return {
      branches,
      users: userCount,
      exceedsBranches: branches > limits.branches,
      exceedsUsers: userCount > limits.users,
    };
  },

  getPlanLimits: (plan: TenantPlan): PlanLimits => PLAN_LIMITS[plan],

  getTenantDetails: (id: string) => {
    const t = tenants.find((x) => x.id === id);
    if (!t) return ok(null);
    const branchList = stores.filter((s) => s.tenantId === id);
    const userList = users.filter((u) => u.tenantId === id);
    return ok({
      tenant: { ...t },
      branches: branchList.length,
      users: userList.length,
      limits: PLAN_LIMITS[t.plan],
    });
  },
};
