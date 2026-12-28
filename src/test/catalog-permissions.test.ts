import { afterEach, expect, it } from "vitest";
import { authApi } from "@/services/api/auth";
import { categoriesApi } from "@/services/api/categories";
import { categories, modifierGroups, products, stockMovements, users } from "@/services/api/mockData";
import { modifiersApi } from "@/services/api/modifiers";
import { productsApi } from "@/services/api/products";
import { SESSION_KEYS } from "@/services/session";

const coffee = products.find(p => p.id === "p_ak_1")!;
const category = categories.find(c => c.id === coffee.categoryId)!;
const rows = [{ sku: coffee.sku, name: coffee.name, category: category.name, price: 11 }];
const forbidden = { status: 403, code: "forbidden" };
const cashier = () => authApi.login("demo-shop", "cashier", "demo");
const denied = (action: () => unknown) => expect(async () => action()).rejects.toMatchObject(forbidden);

afterEach(async () => { await authApi.logout(); });

it("rejects a cashier price edit without returning the hidden cost or changing the product", async () => {
  expect((await cashier()).user.id).toBe("u_ak_csh");
  const before = structuredClone(coffee);
  await denied(() => productsApi.update(coffee.id, { price: 9 }));
  expect(coffee).toEqual(before);
});

it("checks the current role before accepting an unchanged edit retry, bulk edits or an earlier CSV preview", async () => {
  await authApi.login("demo-shop", "manager", "demo");
  await authApi.selectStore(coffee.storeId);
  const edit = { cost: 4, expectedCost: 300 };
  const original = coffee.cost;
  try {
    await productsApi.update(coffee.id, edit);
    const preview = await productsApi.previewImport(rows, "update");
    expect(preview.rows[0].previous?.cost).toBe(4);
    expect(preview.summary.update).toBe(1);
    const stockRows = [{ name: "Tea", category: category.name, price: 7, trackStock: true, openingQty: 3 }];
    const opening = await productsApi.previewImport(stockRows, "create");
    expect(opening.summary.create).toBe(1);
    const before = structuredClone({ products, stockMovements });
    await cashier();
    await denied(() => productsApi.update(coffee.id, edit));
    await denied(() => productsApi.update(coffee.id, { cost: 1, expectedCost: 0 }));
    await denied(() => productsApi.bulkUpdate({ productIds: [coffee.id], operation: "set_price", value: 12 }));
    await denied(() => productsApi.bulkUpdate({ productIds: [coffee.id], operation: "set_cost", value: 1, expectedValues: { [coffee.id]: 0 } }));
    await denied(() => productsApi.previewImport(rows, "update"));
    await denied(() => productsApi.previewImport(rows, "create"));
    await denied(() => productsApi.applyImport(rows, "update", preview.previewId!));
    await denied(() => productsApi.applyImport(stockRows, "create", opening.previewId!));
    await authApi.logout();
    await denied(() => productsApi.applyImport(rows, "update", preview.previewId!));
    expect({ products, stockMovements }).toEqual(before);
  } finally {
    coffee.cost = original;
  }
});

it("keeps cashier checkout usable without cost, exact basis or recipe in list and scan responses", async () => {
  const special = { ...coffee, id: "special", sku: "special", costBasis: { amount: 8.99, quantity: 3 }, recipe: [] };
  products.push(special);
  try {
    await authApi.login("demo-shop", "owner", "demo");
    await authApi.selectStore(coffee.storeId);
    expect(await productsApi.findByCode(special.sku)).toMatchObject(special);
    const till = await productsApi.list({ till: true, search: special.sku });
    await cashier();
    const plain = await productsApi.list({ search: special.sku });
    const matches = await productsApi.matches(special.sku);
    const single = await productsApi.findByCode(special.sku);
    for (const item of [till[0], plain[0], matches[0], single]) {
      expect(item).toMatchObject({ id: special.id, price: special.price });
      for (const key of ["cost", "costBasis", "recipe"]) expect(item).not.toHaveProperty(key);
    }
    plain[0].modifierGroupIds.length = 0;
    expect(coffee.modifierGroupIds).toHaveLength(2);
  } finally {
    products.pop();
  }
});

it("blocks other catalog changes and stock details before lookup, validation or posting", async () => {
  await cashier();
  const before = structuredClone({ categories, products, modifierGroups, stockMovements });
  await denied(() => productsApi.create({ ...coffee, sku: "", barcode: "", trackStock: true, stockQty: 2 }));
  await denied(() => productsApi.duplicate(coffee.id));
  await denied(() => productsApi.archive(coffee.id));
  await denied(() => productsApi.restore(coffee.id));
  await denied(() => productsApi.remove(coffee.id));
  await denied(() => productsApi.lowStock());
  await denied(() => productsApi.balance(coffee.id));
  await denied(() => productsApi.movements(coffee.id));
  await denied(() => productsApi.adjustStock("p_ak_7", { delta: 1, reason: "restock" }, "retry"));
  await denied(() => categoriesApi.create(category));
  await denied(() => categoriesApi.update(category.id, { name: "New" }));
  await denied(() => categoriesApi.remove(category.id));
  const group = (await modifiersApi.list())[0];
  await denied(() => modifiersApi.createGroup({ ...group, options: [] }));
  await denied(() => modifiersApi.updateGroup(group.id, { name: "New" }));
  await denied(() => modifiersApi.removeGroup(group.id));
  await denied(() => modifiersApi.addOption(group.id, { name: "New", priceDelta: 1 }));
  await denied(() => modifiersApi.removeOption(group.id, group.options[0].id));
  expect({ categories, products, modifierGroups, stockMovements }).toEqual(before);
});

it("uses the selected branch role and rejects invalid tenant or branch membership", async () => {
  const manager = users.find(u => u.id === "u_ak_mgr")!;
  const original = manager.rolesByStore;
  try {
    manager.rolesByStore = { s_ak_market: "cashier" };
    await authApi.login("demo-shop", "manager", "demo");
    await denied(() => productsApi.list());
    await authApi.selectStore("s_ak_market");
    expect(await productsApi.findByCode("RTL-100")).not.toHaveProperty("cost");
    await denied(() => productsApi.update("p_akm_1", { price: 10 }));
    await authApi.selectStore(coffee.storeId);
    expect(await productsApi.findByCode("RTL-100")).toBeNull();
    expect(await productsApi.update(coffee.id, { price: coffee.price })).toMatchObject({ cost: coffee.cost });
    localStorage.setItem(SESSION_KEYS.tenant, "t_demo_cafe");
    await denied(() => productsApi.previewImport(rows, "update"));
    localStorage.setItem(SESSION_KEYS.tenant, manager.tenantId!);
    localStorage.setItem(SESSION_KEYS.store, "s_dc_cafe");
    await denied(() => productsApi.list());
    await denied(() => productsApi.update("p_dc_1", { price: 10 }));
    await cashier();
    localStorage.setItem(SESSION_KEYS.store, "s_ak_market");
    await denied(() => productsApi.matches("RTL-100"));
    await denied(() => categoriesApi.list());
    await denied(() => modifiersApi.list());
  } finally {
    manager.rolesByStore = original;
  }
});
