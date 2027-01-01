import { signInCatalogManager } from "./demoCatalog";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { productsApi } from "@/services/api/products";
import { categories, products, stockMovements } from "@/services/api/mockData";
import { ordersApi } from "@/services/api/orders";
import { parseCatalogCsv, productsToCsv } from "@/features/products/utils/catalogCsv";

beforeEach(signInCatalogManager);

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
  it("round-trips paid, free and unknown costs without exporting a rounded unit cost", async () => {
    const item = { ...data, id: "source", storeId: "source", cost: 0, barcode: undefined };
    const paid = { ...item, costBasis: { amount: 4, quantity: 1000 } };
    expect(productsToCsv([paid], [category])).not.toBe(productsToCsv([item], [category]));
    const csv = productsToCsv([paid, { ...item, sku: "B", cost: 1, costBasis: { amount: 996, quantity: 1000 } },
      { ...item, sku: "C" }, { ...item, sku: "D", cost: undefined }], [category]);
    const rows = parseCatalogCsv(csv);
    expect(rows.map(row => [row.cost, row.costAmount, row.costQuantity])).toEqual([
      ["", "4.00", "1000"], ["", "996.00", "1000"], ["0.00", "", ""], ["", "", ""],
    ]);
    const preview = await productsApi.previewImport(rows, "create");
    expect(preview.summary.create).toBe(4);
    const result = await productsApi.applyImport(rows, "create", preview.previewId!);
    expect(result.products.map(p => [p.cost, p.costBasis])).toEqual([
      [0, paid.costBasis], [1, { amount: 996, quantity: 1000 }], [0, undefined], [undefined, undefined],
    ]);
    const edit = [{ ...rows[0], price: "2.00" }];
    const review = await productsApi.previewImport(edit, "update");
    expect((await productsApi.applyImport(edit, "update", review.previewId!)).products[0].costBasis).toEqual(paid.costBasis);
    for (const patch of [{ costAmount: "3.99" }, { cost: "0" }, { costAmount: "4.001" }, { costQuantity: "" }]) {
      expect((await productsApi.previewImport([{ ...rows[0], ...patch }], "update")).summary.invalid).toBe(1);
    }
  });

  it("requires a reviewed replacement when changing units and exports only the new cost", async () => {
    const rows = parseCatalogCsv(`name,category,price,sku,unit,costAmount,costQuantity\nTea,${category.name},1,UNIT-1,kg,1.00,1.5`);
    const preview = await productsApi.previewImport(rows, "create");
    const { products: [tea] } = await productsApi.applyImport(rows, "create", preview.previewId!);
    const expectedCost = { amountCents: 100, quantityUnits: 1500 };
    const edit = { unit: "piece" as const, cost: 0.67, expectedCost, expectedSaleUnit: "kg" as const };
    for (const patch of [{}, { expectedCost }, { cost: 0.67 }, { cost: 0.67, expectedCost: 67 },
      { cost: 0, expectedCost: { amountCents: 200, quantityUnits: 3000 } }]) {
      await expect(async () => productsApi.update(tea.id, { unit: "piece", price: 5, ...patch }))
        .rejects.toMatchObject({ status: 422, fields: { expectedCost: expect.any(Array) } });
    }
    expect(await productsApi.findByCode("UNIT-1")).toMatchObject({ unit: "kg", price: 1, costBasis: { amount: 1, quantity: 1.5 } });
    const updated = await productsApi.update(tea.id, edit);
    expect(updated).not.toHaveProperty("expectedSaleUnit");
    expect(await productsApi.update(tea.id, edit)).toEqual(updated);
    const exported = parseCatalogCsv(productsToCsv([updated], [category]));
    expect(exported[0]).toMatchObject({ unit: "piece", cost: "0.67", costAmount: "", costQuantity: "" });
    expect((await productsApi.previewImport(exported, "update")).summary.update).toBe(1);
    expect(await productsApi.update(tea.id, { unit: "box" })).toMatchObject({ unit: "box", cost: 0.67 });
  });

  it("rejects incomplete CSV decimals while accepting localized purchase amounts", async () => {
    const row = { name: "Rice", category: category.name, price: 5, unit: "kg", costAmount: "٠٫٥٠", costQuantity: "1.5" };
    expect((await productsApi.previewImport([row], "create")).summary.create).toBe(1);
    for (const patch of [{ costAmount: ".50" }, { costAmount: "1." }, { costQuantity: ".25" }, { costQuantity: "2." }]) {
      expect((await productsApi.previewImport([{ ...row, ...patch }], "create")).rows[0].errors).toEqual(["cost_basis_invalid"]);
    }
  });

  it("checks the sale unit even when costs match and never carries a hidden threshold into a new unit", async () => {
    const { id } = await productsApi.create({ ...data, stockQty: 0, lowStockThreshold: 0.125 });
    const change = { unit: "piece" as const, expectedSaleUnit: "kg" as const, price: 1 };
    for (const patch of [{}, { lowStockThreshold: 0.125 }, { lowStockThreshold: -1 }]) {
      await expect(async () => productsApi.update(id, { ...change, ...patch }))
        .rejects.toMatchObject({ status: 422, fields: { lowStockThreshold: expect.any(Array) } });
    }
    expect(await productsApi.findByCode(data.sku)).toMatchObject({ unit: "kg", lowStockThreshold: 0.125, price: 8 });
    const saved = await productsApi.update(id, { ...change, lowStockThreshold: 3 });
    expect(await productsApi.update(id, { ...change, lowStockThreshold: 3 })).toEqual(saved);
    for (const patch of [{ price: 9 }, { cost: 2.5, expectedCost: 400 }, { lowStockThreshold: 0.5 }, { trackStock: false },
      { unit: "piece" as const, lowStockThreshold: 4 }]) {
      await expect(async () => productsApi.update(id, { ...patch, expectedSaleUnit: "kg" }))
        .rejects.toMatchObject({ status: 422, fields: { expectedSaleUnit: expect.any(Array) } });
    }
    expect(await productsApi.findByCode(data.sku)).toMatchObject({ unit: "piece", price: 1, cost: 4, trackStock: true, lowStockThreshold: 3 });
    expect(await productsApi.update(id, { trackStock: false, expectedSaleUnit: "piece" })).toMatchObject({ trackStock: false, lowStockThreshold: 3 });
    await productsApi.update(id, { trackStock: true, expectedSaleUnit: "piece", lowStockThreshold: 0 });
    expect(await productsApi.findByCode(data.sku)).toMatchObject({ unit: "piece", trackStock: true, lowStockThreshold: 0 });
    await productsApi.update(id, { unit: "kg", lowStockThreshold: 0.125 });
    expect(await productsApi.update(id, { unit: "piece", trackStock: false })).toMatchObject({ lowStockThreshold: 0 });
  });

  it("checks history before reconciling a cost even when the stock balance is back to zero", async () => {
    const product = await productsApi.create(data);
    await productsApi.adjustStock(product.id, { reason: "damage", delta: -0.25 });
    await expect(async () => productsApi.update(product.id, { unit: "piece", cost: 1 }))
      .rejects.toMatchObject({ status: 422, fields: { unit: expect.any(Array) } });
    expect(await productsApi.findByCode(data.sku)).toMatchObject({ stockQty: 0, unit: "kg", cost: 4 });
  });

  it("requires deliberate updates and protects unmentioned fields and later edits", async () => {
    const p = await productsApi.create(data);
    const rows = [{ sku: data.sku, price: "١٫٠٥", name: data.name, category: category.name }];
    expect((await productsApi.previewImport(rows, "create")).summary.invalid).toBe(1);
    const preview = await productsApi.previewImport(rows, "update");
    expect(preview.rows[0].data.price).toBe(1.05);
    await productsApi.update(p.id, { price: 4 });
    await expect(productsApi.applyImport(rows, "update", preview.previewId!)).rejects.toMatchObject({
      status: 422, fields: { previewId: expect.any(Array) },
    });
    const fresh = await productsApi.previewImport(rows, "update");
    const result = await productsApi.applyImport(rows, "update", fresh.previewId!);
    expect(result.products[0]).toMatchObject({ ...data, price: 1.05 });
    expect((await productsApi.movements(p.id))).toHaveLength(1);
  });

  it("preserves a rounded purchase on import until the cost actually changes", async () => {
    const product = await productsApi.create(data);
    const basis = { amount: 11.99, quantity: 3 };
    products.find(p => p.id === product.id)!.costBasis = basis;
    for (const cost of [4, 5]) {
      const rows = [{ sku: data.sku, name: data.name, category: category.name, price: data.price, cost }];
      const preview = await productsApi.previewImport(rows, "update");
      const result = await productsApi.applyImport(rows, "update", preview.previewId!);
      expect(result.products[0].costBasis).toEqual(cost === 4 ? basis : undefined);
    }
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

it("never converts Arabic grouping into a decimal stock or purchase quantity during import", async () => {
  const [row] = parseCatalogCsv("name,category,price,unit,trackStock,openingQty,lowStockThreshold,costAmount,costQuantity\n" +
    `Olive oil,${category.name},١٢٫٥٠,liter,yes,١٢،٠٠٠,٣،٠٠٠,١٠٠,١٢،٠٠٠`);
  expect(row.price).toBe("12.50");
  expect(row.openingQty).toBe("12،000");
  for (const input of [row, { ...row, openingQty: "١٢،٠٠٠", lowStockThreshold: "٣،٠٠٠", costQuantity: "١٢،٠٠٠" }]) {
    const preview = await productsApi.previewImport([input], "create");
    expect(preview.rows[0].errors).toEqual(expect.arrayContaining([
      "openingQty_invalid", "lowStockThreshold_invalid", "cost_basis_invalid",
    ]));
  }
});
