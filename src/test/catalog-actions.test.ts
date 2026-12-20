import { afterEach, describe, expect, it } from "vitest";
import { productsApi } from "@/services/api/products";
import { categories, products, stockMovements } from "@/services/api/mockData";
import { ordersApi } from "@/services/api/orders";

const initialProducts = products.slice();
const initialMovements = stockMovements.slice();
const category = categories.find(c => c.storeId === "store_1" && c.active)!;
const data = { name: "Olives", nameAr: "زيتون", price: 8, cost: 4, trackStock: true, unit: "kg" as const,
  stockQty: 0.25, sku: "OLIVE-210", barcode: "001304", categoryId: category.id, active: true, modifierGroupIds: [] };
afterEach(() => {
  products.splice(0, products.length, ...initialProducts);
  stockMovements.splice(0, stockMovements.length, ...initialMovements);
});

describe("demo catalog", () => {
  it("requires deliberate updates and protects unmentioned fields and later edits", async () => {
    const p = await productsApi.create(data);
    const rows = [{ sku: data.sku, price: "١٫٠٥", name: data.name, category: category.name }];
    expect((await productsApi.previewImport(rows, "create")).summary.invalid).toBe(1);
    const preview = await productsApi.previewImport(rows, "update");
    expect(preview.rows[0].data.price).toBe(1.05);
    await productsApi.update(p.id, { price: 4 });
    await expect(productsApi.applyImport(rows, "update", preview.previewId!)).rejects.toThrow();
    const fresh = await productsApi.previewImport(rows, "update");
    const result = await productsApi.applyImport(rows, "update", fresh.previewId!);
    expect(result.products[0]).toMatchObject({ ...data, price: 1.05 });
    expect((await productsApi.movements(p.id))).toHaveLength(1);
  });

  it("rolls back a second invalid row and rejects code reuse, negative balances and stale edit stock", async () => {
    const p = await productsApi.create(data);
    const rows = [{ name: data.name, category: category.name, sku: data.sku, price: 4 },
      { name: "Bad", category: "missing", price: 4 }];
    const preview = await productsApi.previewImport(rows, "update");
    await expect(productsApi.applyImport(rows, "update", preview.previewId!)).rejects.toThrow();
    expect((await productsApi.findByCode(data.sku))?.price).toBe(8);
    expect(() => productsApi.create({ ...data, barcode: data.sku, sku: "absent" })).toThrow();
    expect(() => productsApi.update(p.id, { stockQty: 5 })).toThrow();
    expect(() => productsApi.adjustStock(p.id, { reason: "waste", delta: -0.251 })).toThrow();
    expect((await productsApi.findByCode(data.barcode))?.stockQty).toBe(0.25);
  });

  it("validates the complete sale before changing any balance", async () => {
    const p = await productsApi.create(data);
    const item = { productId: p.id, quantity: 0.2, name: p.name, unitPrice: p.price, modifiers: [] };
    expect(() => ordersApi.create({ cashierId: "test", cashSessionId: "s", items: [item, item],
      payments: [{ method: "cash", amount: 3.2 }] })).toThrow();
    expect((await productsApi.findByCode(data.sku))?.stockQty).toBe(0.25);
  });
});
