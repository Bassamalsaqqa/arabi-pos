import type { AuthSession, Store, Tenant, User } from "@/types";
import { stores, tenants, users } from "./mockData";
import { branchRole, SESSION_KEYS, ok } from "./_utils";

import { InvalidCredentialsError, TenantSuspendedError } from "../session";
export { InvalidCredentialsError, TenantSuspendedError } from "../session";

function ls(): Storage | null {
  return typeof window !== "undefined" ? window.localStorage : null;
}

export function abilitiesFor(role: User["role"]): string[] {
  switch (role) {
    case "owner": return ["*"];
    case "manager": return ["pos.sell", "pos.discount", "pos.refund", "pos.void", "inventory.read", "inventory.adjust", "catalog.write", "expenses.write", "bills.pay", "reports.read"];
    default: return ["pos.sell", "inventory.read"];
  }
}

function buildSession(user: User): AuthSession {
  const tenant = tenants.find((t) => t.id === user.tenantId);
  if (!tenant) throw new InvalidCredentialsError();
  const accessibleIds = user.storeIds && user.storeIds.length > 0 ? user.storeIds : [user.storeId];
  const accessible = stores.filter((s) => s.tenantId === tenant.id && accessibleIds.includes(s.id));
  const selectedId = ls()?.getItem(SESSION_KEYS.store) ?? null;
  const selected = selectedId ? accessible.find((s) => s.id === selectedId) ?? null : null;
  let register: AuthSession["register"] = null;
  try {
    const raw = typeof window !== "undefined" ? window.sessionStorage.getItem("pos.mock.register") : null;
    register = raw ? JSON.parse(raw) as AuthSession["register"] : null;
    if (register?.storeId !== selected?.id) register = null;
  } catch {
    register = null;
  }
  const role = branchRole(user, selected?.id ?? user.storeId);
  const { realTenantId: _adminOnly, ...merchantTenant } = tenant;
  return {
    user: { ...user, role },
    tenant: { isPractice: false, ...merchantTenant },
    stores: accessible.map((s) => ({ ...s })),
    selectedStore: selected ? { ...selected } : null,
    abilities: abilitiesFor(role),
    register,
  };
}

function persist(tenant: Tenant, user: User, store: Store | null) {
  const storage = ls();
  if (!storage) return;
  storage.setItem(SESSION_KEYS.tenant, tenant.id);
  storage.setItem(SESSION_KEYS.user, user.id);
  if (store) storage.setItem(SESSION_KEYS.store, store.id);
  else storage.removeItem(SESSION_KEYS.store);
}

function clearSession(preserveRememberedCompany = true) {
  const storage = ls();
  if (!storage) return;
  storage.removeItem(SESSION_KEYS.tenant);
  storage.removeItem(SESSION_KEYS.user);
  storage.removeItem(SESSION_KEYS.store);
  if (!preserveRememberedCompany) storage.removeItem(SESSION_KEYS.rememberedCompany);
}

export const authApi = {
  /**
   * Mock SaaS login. Validates company code, tenant status, and user membership.
   * Password is not checked beyond non-empty (demo-only).
   */
  login: async (companyCode: string, username: string, password: string, rememberCompany?: boolean) => {
    const code = (companyCode || "").trim().toLowerCase();
    const uname = (username || "").trim().toLowerCase();
    if (!code || !uname || !password) throw new InvalidCredentialsError();

    const tenant = tenants.find(
      (t) => (t.companyCode ?? "").toLowerCase() === code || (code === "demo-shop" && t.id === "t_abu_khalaf"),
    );
    if (!tenant) throw new InvalidCredentialsError();
    if (tenant.status === "suspended") throw new TenantSuspendedError();

    const user = users.find(
      (u) => u.tenantId === tenant.id && u.username.toLowerCase() === uname && u.active,
    );
    if (!user) throw new InvalidCredentialsError();

    const accessibleIds = user.storeIds && user.storeIds.length > 0 ? user.storeIds : [user.storeId];
    const accessible = stores.filter((s) => s.tenantId === tenant.id && accessibleIds.includes(s.id));
    const auto = accessible.length === 1 ? accessible[0] : null;
    persist(tenant, user, auto);

    const storage = ls();
    if (storage) {
      if (rememberCompany) storage.setItem(SESSION_KEYS.rememberedCompany, tenant.companyCode ?? "");
      else storage.removeItem(SESSION_KEYS.rememberedCompany);
    }

    return ok<AuthSession>(buildSession(user));
  },

  logout: async () => {
    clearSession(true);
    return ok({ ok: true });
  },

  current: () => {
    const id = ls()?.getItem(SESSION_KEYS.user);
    const user = id ? users.find((u) => u.id === id) ?? null : null;
    if (!user) return ok<AuthSession | null>(null);
    try {
      return ok<AuthSession | null>(buildSession(user));
    } catch {
      return ok<AuthSession | null>(null);
    }
  },

  selectStore: async (storeId: string) => {
    const userId = ls()?.getItem(SESSION_KEYS.user);
    const user = userId ? users.find((u) => u.id === userId) : null;
    if (!user) throw new InvalidCredentialsError();
    const accessibleIds = user.storeIds && user.storeIds.length > 0 ? user.storeIds : [user.storeId];
    if (!accessibleIds.includes(storeId)) throw new Error("auth/store-not-allowed");
    ls()?.setItem(SESSION_KEYS.store, storeId);
    if (typeof window !== "undefined") window.sessionStorage.removeItem("pos.mock.register");
    return ok<AuthSession>(buildSession(user));
  },

  listMyStores: () => {
    const userId = ls()?.getItem(SESSION_KEYS.user);
    const user = userId ? users.find((u) => u.id === userId) : null;
    if (!user) return ok<Store[]>([]);
    const accessibleIds = user.storeIds && user.storeIds.length > 0 ? user.storeIds : [user.storeId];
    return ok<Store[]>(stores.filter((s) => s.tenantId === user.tenantId && accessibleIds.includes(s.id)).map((s) => ({ ...s })));
  },

  rememberedCompanyCode: (): string | null => ls()?.getItem(SESSION_KEYS.rememberedCompany) ?? null,
};
