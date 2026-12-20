import { beforeEach, describe, expect, it } from "vitest";
import { api } from "@/services/api";
import { TenantSuspendedError } from "@/services/api/auth";

beforeEach(() => {
  window.localStorage.clear();
});

function trial(code: string) {
  return { status: "trial", plan: "trial", ownerEmail: code + "@example.test", companyCode: code } as const;
}

describe("admin tenant lifecycle", () => {
  it("createTenant creates tenant + store + owner", async () => {
    const code = `acme-${Date.now()}`;
    const res = await api.admin.createTenant({
      name: "Acme",
      ...trial(code),
      ownerName: "Owner One",
      ownerUsername: "owner1",
      ownerPassword: "owner1",
      branchName: "Main",
    });
    expect(res.tenant.companyCode).toBe(code);
    expect(res.tenant.storesCount).toBe(1);
    expect(res.tenant.usersCount).toBe(1);
    expect(res.store.tenantId).toBe(res.tenant.id);
    expect(res.owner.tenantId).toBe(res.tenant.id);
    expect(res.owner.storeIds).toEqual([res.store.id]);
  });

  it("rejects duplicate company codes", async () => {
    const code = `dup-${Date.now()}`;
    await api.admin.createTenant({ name: "X", ...trial(code), ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "Main" });
    await expect(
      api.admin.createTenant({ name: "Y", ...trial(code), ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "Main" }),
    ).rejects.toMatchObject({ field: "companyCode" });
  });

  it("created active tenant can log in immediately", async () => {
    const code = `lognow-${Date.now()}`;
    await api.admin.createTenant({
      name: "Login Now", ...trial(code), ownerName: "O", ownerUsername: "ownerx",
      ownerPassword: "owner1", branchName: "Main", status: "active", billingInterval: "monthly", rate: 0,
    });
    const session = await api.auth.login(code, "ownerx", "anything");
    expect(session.tenant.companyCode).toBe(code);
    expect(session.user.username).toBe("ownerx");
  });

  it("suspended tenant created by admin is blocked from login", async () => {
    const code = `sus-${Date.now()}`;
    const result = await api.admin.createTenant({
      name: "Sus", ...trial(code), ownerName: "O", ownerUsername: "owner",
      ownerPassword: "owner1", branchName: "Main",
    });
    await api.admin.updateTenant(result.tenant.id, { status: "suspended", reason: "Shop closed" });
    await expect(api.auth.login(code, "owner", "x")).rejects.toBeInstanceOf(TenantSuspendedError);
  });

  it("createTenantStore adds branch under tenant and grants owner access", async () => {
    const code = `mb-${Date.now()}`;
    const created = await api.admin.createTenant({
      name: "Multi", ...trial(code), ownerName: "O", ownerUsername: "owner",
      ownerPassword: "owner1", branchName: "Main",
    });
    const branch = await api.admin.createTenantStore(created.tenant.id, { name: "Second" });
    expect(branch.tenantId).toBe(created.tenant.id);
    const list = (await api.admin.company(created.tenant.id)).stores;
    expect(list.length).toBe(2);
    // owner gained access to the new branch
    const session = await api.auth.login(code, "owner", "x");
    expect(session.stores.map((s) => s.id).sort()).toEqual([created.store.id, branch.id].sort());
  });

  it("company returns only that tenant's stores", async () => {
    const a = await api.admin.createTenant({ name: "A", ...trial("a-" + Date.now()), ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "M" });
    const b = await api.admin.createTenant({ name: "B", ...trial("b-" + Date.now()), ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "M" });
    const aStores = (await api.admin.company(a.tenant.id)).stores;
    expect(aStores.every((s) => s.tenantId === a.tenant.id)).toBe(true);
    expect(aStores.find((s) => s.tenantId === b.tenant.id)).toBeUndefined();
  });
});
