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

it("keeps the destination cost and waits for a rejected item to physically return", async () => {
  const order = await draft();
  await api.send(order.id, order.revision);
  branch("south");
  const itemId = order.items[0].id;
  const received = await api.receive(order.id, { items: [{ itemId, quantity: 3 }], expectedRevision: 2 });
  expect(products[2]).toMatchObject({ cost: 5, stockQty: 13 });
  expect(received.items[0].inTransitQuantity).toBe(2);
  expect(await productsApi.balance("south1")).toMatchObject({ incoming: 2, outgoing: 0, stockQty: 13, unexplained: 10, changes: { transfer_in: 3 } });
  const change = { itemId, quantity: 2, reason: "pack" };
  await api.resolve(order.id, { ...change, action: "rejected", expectedRevision: 3 });
  expect(products[0].stockQty).toBe(5);
  branch("north");
  const done = await api.resolve(order.id, { ...change, action: "returned", expectedRevision: 4, fromRejected: true });
  expect(done.status).toBe("resolved");
  expect(done.items[0].inTransitQuantity).toBe(0);
  expect(products[0].stockQty).toBe(7);
  expect(await productsApi.balance("north1")).toMatchObject({ incoming: 0, outgoing: 0, stockQty: 7, net: -3, changes: { transfer_return: 2, transfer_out: -5 } });
  expect(stockMovements).toHaveLength(3);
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
