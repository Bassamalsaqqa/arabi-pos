import { beforeEach, describe, expect, it } from "vitest";
import { api } from "@/services/api";
import { stockMovements } from "@/services/api/mockData";

beforeEach(() => { window.localStorage.clear(); });

describe("starter presets", () => {
  it("market preset seeds market categories and products", async () => {
    const code = `mkt-${Date.now()}`;
    const res = await api.admin.createTenant({
      name: "Mkt", companyCode: code, ownerEmail: code + "@example.test", ownerName: "O", ownerUsername: "owner",
      ownerPassword: "owner1", branchName: "Main", plan: "trial", status: "active", billingInterval: "monthly", rate: 0, isPractice: true, preset: "market",
    });
    await api.auth.login(code, "owner", "x");
    await api.auth.selectStore(res.store.id);
    const cats = await api.categories.list();
    const prods = await api.products.list({});
    expect(cats.length).toBeGreaterThanOrEqual(3);
    expect(prods).toHaveLength(5);
    expect(stockMovements.filter(m => m.storeId === res.store.id).reduce((sum, m) => sum + m.delta, 0)).toBe(250);
    expect(cats.map((c) => c.name)).toEqual(expect.arrayContaining(["Beverages", "Snacks", "Dry goods"]));
    expect(prods.every((p) => p.storeId === res.store.id)).toBe(true);
  });

  it("blank branch stays empty", async () => {
    const code = `bk-${Date.now()}`;
    const res = await api.admin.createTenant({
      name: "BK", companyCode: code, ownerEmail: code + "@example.test", ownerName: "O", ownerUsername: "owner",
      ownerPassword: "owner1", branchName: "Main", plan: "trial", status: "active", billingInterval: "monthly", rate: 0, preset: "blank",
    });
    await api.auth.login(code, "owner", "x");
    await api.auth.selectStore(res.store.id);
    const cats = await api.categories.list();
    const prods = await api.products.list({});
    expect(cats.length).toBe(0);
    expect(prods.length).toBe(0);
  });

  it("created branch with preset is store-scoped", async () => {
    const a = await api.admin.createTenant({
      name: "A", ownerEmail: "a-preset@example.test", companyCode: `a-${Date.now()}`, ownerName: "O", ownerUsername: "owner",
      ownerPassword: "owner1", branchName: "Main", plan: "trial", status: "active", billingInterval: "monthly", rate: 0, isPractice: true, preset: "cafe",
    });
    const b = await api.admin.createTenantStore(a.tenant.id, { name: "Second", preset: "bakery" });
    const empty = await api.admin.createTenantStore(a.tenant.id, { name: "Third", preset: "blank" });
    expect(stockMovements.filter(m => m.storeId === b.id).reduce((sum, m) => sum + m.delta, 0)).toBe(78);
    expect(stockMovements.some(m => m.storeId === empty.id)).toBe(false);
    await api.auth.login(a.tenant.companyCode!, "owner", "x");
    await api.auth.selectStore(a.store.id);
    const aProds = await api.products.list({});
    await api.auth.selectStore(b.id);
    const bProds = await api.products.list({});
    await api.auth.selectStore(empty.id);
    expect(await api.products.list({})).toEqual([]);
    expect(await api.categories.list()).toEqual([]);
    expect(aProds.every((p) => p.storeId === a.store.id)).toBe(true);
    expect(bProds.every((p) => p.storeId === b.id)).toBe(true);
    expect(aProds.length).toBeGreaterThan(0);
    expect(bProds.length).toBeGreaterThan(0);
    expect(aProds.map((p) => p.id)).not.toEqual(bProds.map((p) => p.id));
  });
});
