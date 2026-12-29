import type { Store, Tenant, User } from "@/types";
import { planRate } from "@/utils/billing";
import type {
  AdminUser, BranchInput, CompanyChanges, CompanyDetails, CompanyInput, CompanySetup, PlatformPolicy, ResetOwner,
} from "@/types/platform";
import {
  auditLogs, cashSessions, categories, makeStore, openingMovements, planDefinitions, products, stockMovements, stores,
  subscriptions, tenants, users,
} from "./mockData";
import { mockOverview } from "./platformBilling";
import { createInitialSubscription } from "./platformTerms";
import { appendAuditLog } from "./platformActivity";
import { branchRole, ok, uid } from "./_utils";
import { buildPresetSeed, STARTER_PRESETS } from "./_starterPresets";

const adminKey = "pos.admin";
let policy: PlatformPolicy = { minimumPasswordLength: 6, trialDurationDays: 14, revision: "1" };

export class ValidationError extends Error {
  constructor(public field: string) { super("admin/validation/" + field); }
}

function required(value: string | undefined, field: string) {
  if (!value?.trim()) throw new ValidationError(field);
  return value.trim();
}

function company(id: string): CompanyDetails {
  const tenant = tenants.find(row => row.id === id);
  if (!tenant) throw new ValidationError("tenantId");
  const branches = stores.filter(row => row.tenantId === id);
  const ids = new Set(branches.map(row => row.id));
  const people = users.filter(row => row.tenantId === id).map(row => ({
    ...row, rolesByStore: Object.fromEntries((row.storeIds ?? [row.storeId]).filter(s => ids.has(s)).map(s => [s, branchRole(row, s)])),
  }));
  return {
    tenant: {
      isPractice: false, realTenantId: null, ...tenant, revision: tenant.revision ?? "1", storesCount: branches.length, usersCount: people.length,
      activeUsersCount: people.filter(person => person.active).length,
      productsCount: products.filter(product => ids.has(product.storeId)).length,
      openShiftsCount: cashSessions.filter(session => ids.has(session.storeId) && session.status === "open").length,
    },
    stores: branches.map(row => ({ ...row })), users: people,
  };
}

function newBranch(tenant: Tenant, input: BranchInput, first = false) {
  const preset = input.preset === undefined ? "blank" : input.preset;
  if (!STARTER_PRESETS.includes(preset) || (preset !== "blank" && tenant.isPractice !== true)) throw new ValidationError("preset");
  const store = makeStore(uid("s"), tenant.id, required(input.name, "name"), {
    nameAr: input.nameAr, branchType: first ? "main" : "other", businessType: input.businessType ?? "",
    address: input.address ?? "", phone: input.phone ?? "",
  });
  const seed = buildPresetSeed(preset, store.id);
  stores.push(store);
  categories.push(...seed.categories);
  products.push(...seed.products);
  stockMovements.unshift(...openingMovements(seed.products));
  return store;
}

function email(value: string, except?: string) {
  const normalized = required(value, "ownerEmail").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ||
    tenants.some(t => t.id !== except && t.ownerEmail.toLowerCase() === normalized)) throw new ValidationError("ownerEmail");
  return normalized;
}

function practiceSource(input: CompanyInput) {
  const { isPractice, preset, practiceSourceId, practiceReviewed } = input;
  if ("realTenantId" in input) throw new ValidationError("realTenantId");
  if (isPractice !== undefined && typeof isPractice !== "boolean") throw new ValidationError("isPractice");
  if (practiceSourceId === undefined) {
    if (isPractice && (!preset || preset === "blank")) throw new ValidationError("preset");
    if (practiceReviewed !== undefined) throw new ValidationError("practiceReviewed");
    return;
  }
  const source = tenants.find(t => t.id === practiceSourceId);
  if (!source?.isPractice || source.realTenantId) throw new ValidationError("practiceSourceId");
  if (isPractice) throw new ValidationError("isPractice");
  if (practiceReviewed !== true) throw new ValidationError("practiceReviewed");
  return source;
}

export const adminApi = {
  overview: mockOverview,
  getSecuritySettings: () => ok({ ...policy }),
  updateSecuritySettings: async (settings: PlatformPolicy) => {
    if (settings.revision !== policy.revision) throw new ValidationError("revision");
    if (!Number.isInteger(settings.minimumPasswordLength) || settings.minimumPasswordLength < 6 || settings.minimumPasswordLength > 64)
      throw new ValidationError("minimumPasswordLength");
    if (!Number.isInteger(settings.trialDurationDays) || settings.trialDurationDays < 1 || settings.trialDurationDays > 90)
      throw new ValidationError("trialDurationDays");
    const before = policy;
    policy = { ...settings, revision: String(+policy.revision + 1) };
    appendAuditLog({ action: "platform.security.updated", targetId: "security.password", targetType: "platform_setting", before, after: policy });
    return ok({ ...policy });
  },
  login: async (_email: string, _password: string) => {
    const admin: AdminUser = { id: "admin_1", name: "Platform Admin", email: "admin@example.test", canManageBilling: true };
    sessionStorage.setItem(adminKey, JSON.stringify(admin));
    return ok(admin);
  },
  logout: async () => {
    sessionStorage.removeItem(adminKey);
    return ok({ ok: true });
  },
  current: () => {
    try {
      const raw = sessionStorage.getItem(adminKey);
      return ok<AdminUser | null>(raw ? JSON.parse(raw) : null);
    } catch { return ok<AdminUser | null>(null); }
  },
  listTenants: () => ok<Tenant[]>(tenants.map(t => company(t.id).tenant)),
  company: async (id: string) => ok(company(id)),
  createTenant: async (input: CompanyInput) => {
    const source = practiceSource(input);
    const code = required(input.companyCode, "companyCode").toLowerCase();
    if (!/^[a-z0-9_-]{1,80}$/.test(code) || tenants.some(t => t.companyCode === code)) throw new ValidationError("companyCode");
    if (!["trial", "active"].includes(input.status)) throw new ValidationError("status");
    if (required(input.ownerPassword, "ownerPassword").length < policy.minimumPasswordLength) throw new ValidationError("ownerPassword");
    if (input.status === "trial" && (source || input.expectedTrialDurationDays != null) && input.expectedTrialDurationDays !== policy.trialDurationDays)
      throw new ValidationError("expectedTrialDurationDays");
    const plan = planDefinitions.find(p => p.code === input.plan && p.active && p.currency === "ILS");
    if (!plan) throw new ValidationError("plan");
    if ((source || input.planRevision != null) && input.planRevision !== plan.revision) throw new ValidationError("planRevision");
    if ((source || input.status === "active" || input.billingInterval !== undefined)
      && input.billingInterval !== "monthly" && input.billingInterval !== "yearly") throw new ValidationError("billingInterval");
    const rate = planRate(plan, input.billingInterval ?? "monthly");
    if (rate == null || ((source || input.status === "active" || input.rate != null) && input.rate !== rate))
      throw new ValidationError("rate");
    const tenant: Tenant = {
      id: uid("t"), companyCode: code, name: required(input.name, "name"), nameAr: input.nameAr,
      ownerName: required(input.ownerName, "ownerName"), ownerEmail: email(input.ownerEmail),
      city: input.city || null, plan: input.plan, status: input.status,
      isPractice: input.isPractice ?? false, realTenantId: null,
      createdAt: new Date().toISOString(), storesCount: 1, usersCount: 1,
    };
    const username = required(input.ownerUsername, "ownerUsername").toLowerCase();
    const store = newBranch(tenant, { ...input, name: input.branchName, nameAr: input.branchNameAr, address: input.address || input.city }, true);
    const owner: User = {
      id: uid("u"), tenantId: tenant.id, storeId: store.id, storeIds: [store.id],
      name: tenant.ownerName, username, role: "owner", active: true, createdAt: tenant.createdAt,
    };
    tenants.unshift(tenant);
    users.push(owner);
    createInitialSubscription(tenant.id, tenant.plan, tenant.status, policy.trialDurationDays, input.billingInterval);
    // Complete the link before yielding so a second submit cannot create another shop.
    if (source) source.realTenantId = tenant.id;
    appendAuditLog({ action: "tenant.created", targetType: "tenant", targetId: tenant.id, tenantId: tenant.id,
      after: { ...tenant, practiceSourceId: source?.id, practiceReviewed: input.practiceReviewed, preset: input.preset,
        planRevision: input.planRevision, expectedTrialDurationDays: input.expectedTrialDurationDays,
        billingInterval: input.billingInterval, rate: input.rate }, message: tenant.name });
    return ok<CompanySetup>({ tenant: company(tenant.id).tenant, store: { ...store }, owner: { ...owner } });
  },
  updateTenant: async (id: string, patch: CompanyChanges) => {
    for (const field of ["isPractice", "practiceSourceId", "realTenantId"]) {
      if (field in patch) throw new ValidationError(field);
    }
    const { tenant } = company(id);
    if (patch.revision && patch.revision !== tenant.revision) throw new ValidationError("revision");
    const target = tenants.find(t => t.id === id)!;
    const next = { ...target, revision: String(Number(tenant.revision) + 1) };
    if (patch.name !== undefined) next.name = required(patch.name, "name");
    if (patch.nameAr !== undefined) next.nameAr = patch.nameAr;
    if (patch.city !== undefined) next.city = patch.city;
    if (patch.ownerName !== undefined) next.ownerName = required(patch.ownerName, "ownerName");
    if (patch.ownerEmail !== undefined) next.ownerEmail = email(patch.ownerEmail, id);
    if (patch.status && patch.status !== tenant.status) {
      required(patch.reason, "reason");
      if (patch.status === "suspended") {
        if (tenant.openShiftsCount) throw new ValidationError("openShifts");
        next.status = "suspended";
      } else if (tenant.status === "suspended") {
        const sub = subscriptions.find(s => s.tenantId === id);
        const prior = sub?.status === "suspended" ? sub.pausedFrom?.status : sub?.status;
        const lock = sub && !prior && auditLogs.find(row => row.tenantId === id && row.targetType === "tenant"
          && row.targetId === id && row.action === "tenant.suspended");
        next.status = prior === "trialing" || (lock && lock.before?.status === "trial") ? "trial" : "active";
      } else throw new ValidationError("status");
    }
    Object.assign(target, next);
    const contactChanged = next.ownerName !== tenant.ownerName || next.ownerEmail !== tenant.ownerEmail;
    const action = next.status === tenant.status ? "tenant.updated" : next.status === "suspended" ? "tenant.suspended" : "tenant.activated";
    appendAuditLog({ action, targetType: "tenant", targetId: id, tenantId: id, before: tenant,
      after: { ...next, ...(contactChanged && { contactChanged }) }, reason: patch.reason });
    return ok(company(id).tenant);
  },
  pendingTenantStore: () => null,
  createTenantStore: async (id: string, input: BranchInput) => {
    const owner = users.find(u => u.tenantId === id && u.active && (u.storeIds ?? [u.storeId]).some(s => branchRole(u, s) === "owner"));
    if (!owner) throw new ValidationError("owner");
    const tenant = tenants.find(t => t.id === id);
    if (!tenant) throw new ValidationError("tenantId");
    const branch = newBranch(tenant, input);
    owner.storeIds = [...(owner.storeIds ?? [owner.storeId]), branch.id];
    owner.rolesByStore = { ...owner.rolesByStore, [branch.id]: "owner" };
    appendAuditLog({ action: "branch.created", targetType: "branch", targetId: branch.id, tenantId: id, after: branch, message: branch.name });
    return ok<Store>({ ...branch });
  },
  // Demo sign-in accepts any non-empty password. It cannot change real credentials.
  resetOwner: async (_id: string, _user: string, _input: ResetOwner): Promise<{ id: string }> => {
    throw new ValidationError("demoAccess");
  },
};
