import { beforeEach, describe, expect, it } from "vitest";
import { api } from "@/services/api";
import { TenantSuspendedError, InvalidCredentialsError } from "@/services/api/auth";

beforeEach(() => {
  window.localStorage.clear();
});

describe("SaaS auth", () => {
  it("logs in a valid tenant user and exposes tenant + stores", async () => {
    const session = await api.auth.login("abu-khalaf", "owner", "password");
    expect(session.tenant.companyCode).toBe("abu-khalaf");
    expect(session.user.username).toBe("owner");
    expect(session.stores.length).toBeGreaterThan(1);
  });

  it("returns selectedStore=null when user has multiple stores", async () => {
    const session = await api.auth.login("abu-khalaf", "owner", "password");
    expect(session.selectedStore).toBeNull();
  });

  it("auto-selects the only store when there is one", async () => {
    const session = await api.auth.login("demo-cafe", "owner", "password");
    expect(session.selectedStore?.id).toBe("s_dc_cafe");
  });

  it("blocks suspended tenants", async () => {
    await expect(api.auth.login("suspended-shop", "owner", "password")).rejects.toBeInstanceOf(
      TenantSuspendedError,
    );
  });

  it("rejects unknown company codes", async () => {
    await expect(api.auth.login("nope", "owner", "password")).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
  });

  it("selectStore sets selectedStore and reflects in store API", async () => {
    await api.auth.login("abu-khalaf", "owner", "password");
    await api.auth.selectStore("s_ak_market");
    const store = await api.store.getCurrentStore();
    expect(store.id).toBe("s_ak_market");
    expect(store.currency).toBe("ILS");
  });
});

describe("SaaS store scoping", () => {
  it("products differ between Abu Khalaf branches", async () => {
    await api.auth.login("abu-khalaf", "owner", "password");
    await api.auth.selectStore("store_1");
    const main = await api.products.list({});
    await api.auth.selectStore("s_ak_market");
    const market = await api.products.list({});
    expect(main.length).toBeGreaterThan(0);
    expect(market.length).toBeGreaterThan(0);
    const mainIds = main.map((p) => p.id).sort();
    const marketIds = market.map((p) => p.id).sort();
    expect(mainIds).not.toEqual(marketIds);
    expect(main.every((p) => p.storeId === "store_1")).toBe(true);
    expect(market.every((p) => p.storeId === "s_ak_market")).toBe(true);
  });

  it("default currency falls back to ILS", async () => {
    const store = await api.store.getCurrentStore();
    expect(store.currency).toBe("ILS");
  });
});
