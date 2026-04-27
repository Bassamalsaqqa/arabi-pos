import type { Tenant } from "./mockData";
import { tenants } from "./mockData";
import { ok } from "./_utils";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
}

const ADMIN_LS_KEY = "pos.admin";

export const adminApi = {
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
    if (t) t.status = status;
    return ok(t ? { ...t } : null);
  },
};
