import { beforeEach, describe, expect, it } from "vitest";
import { api } from "@/services/api";
import { DuplicateCompanyCodeError } from "@/services/api/admin";
import { TenantSuspendedError } from "@/services/api/auth";

beforeEach(() => {
  window.localStorage.clear();
});

describe("admin tenant lifecycle", () => {
  it("createTenant creates tenant + store + owner", async () => {
    const code = `acme-${Date.now()}`;
    const res = await api.admin.createTenant({
      name: "Acme",
      companyCode: code,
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
    await api.admin.createTenant({ name: "X", companyCode: code, ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "Main" });
    await expect(
      api.admin.createTenant({ name: "Y", companyCode: code, ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "Main" }),
    ).rejects.toBeInstanceOf(DuplicateCompanyCodeError);
  });

  it("created active tenant can log in immediately", async () => {
    const code = `lognow-${Date.now()}`;
    await api.admin.createTenant({
      name: "Login Now", companyCode: code, ownerName: "O", ownerUsername: "ownerx",
      ownerPassword: "owner1", branchName: "Main", status: "active",
    });
    const session = await api.auth.login(code, "ownerx", "anything");
    expect(session.tenant.companyCode).toBe(code);
    expect(session.user.username).toBe("ownerx");
  });

  it("suspended tenant created by admin is blocked from login", async () => {
    const code = `sus-${Date.now()}`;
    await api.admin.createTenant({
      name: "Sus", companyCode: code, ownerName: "O", ownerUsername: "owner",
      ownerPassword: "owner1", branchName: "Main", status: "suspended",
    });
    await expect(api.auth.login(code, "owner", "x")).rejects.toBeInstanceOf(TenantSuspendedError);
  });

  it("createTenantStore adds branch under tenant and grants owner access", async () => {
    const code = `mb-${Date.now()}`;
    const created = await api.admin.createTenant({
      name: "Multi", companyCode: code, ownerName: "O", ownerUsername: "owner",
      ownerPassword: "owner1", branchName: "Main",
    });
    const branch = await api.admin.createTenantStore(created.tenant.id, { name: "Second" });
    expect(branch.tenantId).toBe(created.tenant.id);
    const list = await api.admin.listTenantStores(created.tenant.id);
    expect(list.length).toBe(2);
    // owner gained access to the new branch
    const session = await api.auth.login(code, "owner", "x");
    expect(session.stores.map((s) => s.id).sort()).toEqual([created.store.id, branch.id].sort());
  });

  it("listTenantStores returns only that tenant's stores", async () => {
    const a = await api.admin.createTenant({ name: "A", companyCode: `a-${Date.now()}`, ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "M" });
    const b = await api.admin.createTenant({ name: "B", companyCode: `b-${Date.now()}`, ownerName: "O", ownerUsername: "owner", ownerPassword: "owner1", branchName: "M" });
    const aStores = await api.admin.listTenantStores(a.tenant.id);
    expect(aStores.every((s) => s.tenantId === a.tenant.id)).toBe(true);
    expect(aStores.find((s) => s.tenantId === b.tenant.id)).toBeUndefined();
  });
});
