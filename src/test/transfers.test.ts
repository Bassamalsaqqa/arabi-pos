import { reportsApi } from "@/services/api/reports";
import { storeApi } from "@/services/api/store";
import { productsApi } from "@/services/api/products";
import { beforeEach, expect, it } from "vitest";
import { inventoryTransfersApi as api } from "@/services/api/inventoryTransfers";
import { inventoryTransfers, products, stockMovements, stores, users } from "@/services/api/mockData";
import { SESSION_KEYS } from "@/services/session";

function branch(id: string) {
  localStorage.setItem(SESSION_KEYS.store, id);
}

beforeEach(() => {
  const owner = { ...users[0], storeIds: ["north", "south"], role: "owner" as const, tenantId: "tenant" };
  users.splice(0, users.length, owner);
  localStorage.setItem(SESSION_KEYS.user, owner.id);
  branch("north");
  const rows = ["north", "south"].map(id => ({ ...structuredClone(stores[0]), id, tenantId: "tenant" }));
  stores.splice(0, stores.length, ...rows);
  const data = { ...products[0], active: true, trackStock: true, unit: "piece" as const, stockQty: 10, cost: 3 };
  products.splice(0, products.length, ...rows.flatMap(({ id }) => ["1", "2"].map(code => ({
    ...data, id: id + code, storeId: id, sku: "00" + code, barcode: "44" + code, cost: id === "south" ? 5 : 3,
  }))));
  stockMovements.length = inventoryTransfers.length = 0;
});

const draft = () => api.create({ destinationStoreId: "south", items: [{ productId: "north1", quantity: 5 }] });

it("rechecks each scanned code and unit before replacing a transfer or dispatching stock", async () => {
  const line = { productId: "north1", quantity: 5, expectedSaleUnit: "piece" as const, scannedCodes: ["001", "441"] };
  const data = { destinationStoreId: "south", items: [line] };
  const saved = await api.create(data);
  const edit = { ...data, expectedRevision: saved.revision };
  products[0].barcode = "new-code";
  products[1].barcode = "441";
  expect(() => api.create(data)).toThrow();
  expect(() => api.update(saved.id, edit)).toThrow();
  expect(await api.get(saved.id)).toEqual(saved);
  products[1].barcode = "442";
  products[0].barcode = "441";
  products[0].unit = "box";
  expect(() => api.update(saved.id, edit)).toThrow();
  products[0].unit = "piece";
  products[1].sku = "441";
  expect(() => api.send(saved.id, saved.revision)).toThrow();
  expect(stockMovements).toHaveLength(0);
  expect(products[0].stockQty).toBe(10);
  expect(inventoryTransfers).toHaveLength(1);
  products[1].active = false;
  await api.send(saved.id, saved.revision);
  products[1].active = true;
  await api.send(saved.id, saved.revision);
  expect(products[0].stockQty).toBe(5);
  expect(stockMovements).toHaveLength(1);
});

it("validates every destination before touching source inventory", async () => {
  const transfer = await api.create({ destinationStoreId: "south", items: [{ productId: "north1", quantity: 5 }, { productId: "north2", quantity: 20 }] });
  await expect(async () => api.send(transfer.id, transfer.revision)).rejects.toThrow();
  expect(products[0].stockQty).toBe(10);
  expect(stockMovements).toHaveLength(0);
  expect(inventoryTransfers[0].items[0].sentQuantity).toBe(0);
  products[3].barcode = "441";
  const ambiguous = await draft();
  await expect(async () => api.send(ambiguous.id, ambiguous.revision)).rejects.toThrow();
});

it.each([
  { draftCost: 0, cost: undefined },
  { draftCost: undefined, cost: 0 },
  { draftCost: 3, cost: 1.25 },
  { draftCost: 3, cost: 0, basis: { amount: 0.01, quantity: 6 } },
])("keeps dispatch cost $cost through partial receipt and physical return", async ({ draftCost, cost, basis }) => {
  products[0].cost = draftCost;
  products[2].price = products[0].price + 1;
  const destinationPrice = products[2].price;
  const order = await draft();
  expect(order.items[0].unitCostSnapshot).toBe(draftCost ?? null);
  products[0].cost = cost;
  products[0].costBasis = basis;
  expect((await api.get(order.id)).items[0].unitCostSnapshot).toBe(draftCost ?? null);
  const sent = await api.send(order.id, order.revision);
  const unitCostSnapshot = cost ?? null;
  expect(sent.items[0].unitCostSnapshot).toBe(unitCostSnapshot);
  expect(!!sent.items[0].costRounded).toBe(!!basis);
  const expectedCost = basis ? { amountCents: 1, quantityUnits: 6000 } : cost == null ? null : Math.round(cost * 100);
  await productsApi.update("north1", { cost: 9, expectedCost });
  expect(products[0].costBasis).toBeUndefined();
  expect((await api.send(order.id, order.revision)).items[0].unitCostSnapshot).toBe(unitCostSnapshot);
  branch("south");
  const itemId = order.items[0].id;
  const received = await api.receive(order.id, { items: [{ itemId, quantity: 3 }], expectedRevision: 2 });
  expect(products[2]).toMatchObject({ price: destinationPrice, cost: 5, stockQty: 13 });
  expect(received.items[0].unitCostSnapshot).toBe(unitCostSnapshot);
  expect(await productsApi.movements("south1")).toMatchObject([{ reason: "transfer_in", unitCostSnapshot }]);
  expect(received.items[0].inTransitQuantity).toBe(2);
  expect(await productsApi.balance("south1")).toMatchObject({ incoming: 2, outgoing: 0, stockQty: 13, unexplained: 10, changes: { transfer_in: 3 } });
  const change = { itemId, quantity: 2, reason: "pack" };
  await api.resolve(order.id, { ...change, action: "rejected", expectedRevision: 3 });
  expect(products[0].stockQty).toBe(5);
  branch("north");
  const done = await api.resolve(order.id, { ...change, action: "returned", expectedRevision: 4, fromRejected: true });
  expect(done.status).toBe("resolved");
  expect(done.items[0].inTransitQuantity).toBe(0);
  expect(done.items[0].unitCostSnapshot).toBe(unitCostSnapshot);
  expect(products[0]).toMatchObject({ cost: 9, stockQty: 7 });
  expect(await productsApi.movements("north1")).toMatchObject([
    { reason: "transfer_return", unitCostSnapshot }, { reason: "transfer_out", unitCostSnapshot },
  ]);
  expect(await productsApi.balance("north1")).toMatchObject({ incoming: 0, outgoing: 0, stockQty: 7, net: -3, changes: { transfer_return: 2, transfer_out: -5 } });
  expect(stockMovements).toHaveLength(3);
  for (const movement of stockMovements) expect(!!movement.costRounded).toBe(!!basis);
});

it("allows draft changes, then binds both branches to the dispatch currency", async () => {
  const transfer = await draft();
  branch("south");
  await storeApi.updateStore({ currency: "USD" });
  branch("north");
  expect(() => api.send(transfer.id, transfer.revision)).toThrow("transfer/currency");
  expect(stockMovements).toHaveLength(0);
  branch("south");
  await storeApi.updateStore({ currency: "ILS" });
  branch("north");
  await api.send(transfer.id, transfer.revision);
  for (const id of ["north", "south"]) {
    branch(id);
    const form = await storeApi.getStoreSettings();
    expect(form.currencyLocked).toBe(true);
    form.settings.currency.code = "USD";
    expect(() => storeApi.updateStoreSettings(form.settings, form.revision)).toThrow("settings.currency.code");
    expect(() => storeApi.updateStore({ currency: "USD" })).toThrow("settings.currency.code");
  }
  const itemId = transfer.items[0].id;
  await api.receive(transfer.id, { items: [{ itemId, quantity: 1 }], expectedRevision: 2 });
  expect((await storeApi.getStoreSettings()).currencyLocked).toBe(true);
  for (const store of stores) store.currency = "USD";
  expect(() => api.receive(transfer.id, { items: [{ itemId, quantity: 1 }], expectedRevision: 3 })).toThrow("transfer/currency");
  expect(products[2].stockQty).toBe(11);
  for (const store of stores) store.currency = "ILS";
});

it("charges confirmed transit damage and missing goods once to the sending branch at dispatch cost", async () => {
  const order = await draft();
  products[0].cost = 0.33;
  products[0].costBasis = { amount: 1, quantity: 3 };
  const sent = await api.send(order.id, order.revision);
  products[0].cost = 9;
  products[0].costBasis = undefined;
  expect((await reportsApi.daily()).inventoryLosses).toBe(0);
  const line = { itemId: sent.items[0].id, quantity: 1, reason: "Transit" };
  branch("south");
  const damage = await api.resolve(order.id, { ...line, action: "damaged", expectedRevision: sent.revision });
  expect((await reportsApi.daily()).inventoryLosses).toBe(0);
  branch("north");
  await api.resolve(order.id, { ...line, action: "missing", expectedRevision: damage.revision });
  expect((await reportsApi.daily()).inventoryLosses).toBe(0.67);
});
