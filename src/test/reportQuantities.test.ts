import { expect, it } from "vitest";
import type { Order } from "@/types";
import { categories, orders, products } from "@/services/api/mockData";
import { reportsApi } from "@/services/api/reports";
import { storeDay } from "@/utils/storeTime";

it("exports signed weights and keeps money when a category has mixed or missing units", async () => {
  const storeId = "store_1";
  const category = { id: "mixed", storeId, name: "Dairy", nameAr: "ألبان", active: true, sortOrder: 1 };
  const snapshot = { categoryIdSnapshot: category.id, categoryNameSnapshot: category.name, modifiers: [] };
  const sale: Order = {
    id: "mixed-sale", storeId, receiptNumber: "mixed-sale", cashierId: "user", status: "completed", createdAt: new Date().toISOString(),
    items: [
      { ...snapshot, id: "one", productId: "carton", name: "Milk", nameAr: "حليب", unit: "piece", quantity: 1,
        unitPrice: 10, unitCostSnapshot: 4, lineTotal: 10 },
      { ...snapshot, id: "two", productId: "cheese", name: "Cheese", nameAr: "جبنة", unit: "kg", quantity: 0.125,
        unitPrice: 24, unitCostSnapshot: 8, lineTotal: 3 },
    ],
    subtotal: 13, total: 13, discount: 0, payments: [{ id: "payment", method: "cash", amount: 13 }],
  };
  const day = storeDay(undefined, sale.createdAt);
  categories.push(category);
  products.push({ id: "cheese", storeId, categoryId: category.id, name: "Cheese", nameAr: "جبنة", unit: "kg",
    trackStock: true, stockQty: -0.125, price: 24, active: true, modifierGroupIds: [] });
  orders.push(sale);
  try {
    const report = await reportsApi.range(day, day);
    expect(report.categories.find(c => c.id === category.id)).toMatchObject({
      name: "Dairy", nameAr: "ألبان", sales: 13, margin: 8, quantity: null, unit: null,
    });
    expect(report.exceptions.items.find(e => e.entityId === "cheese")).toMatchObject({
      type: "negative_stock", value: -0.125, label: "Cheese", nameAr: "جبنة", unit: "kg",
    });
    const csv = (await reportsApi.rangeCsv(day, day)).content;
    expect(csv).toContain('"Dairy","","13.00","8.00","ألبان",""');
    expect(csv).toContain('"Cheese","0.125","3.00","2.00","جبنة","kg"');
    expect(csv).toContain('"Cheese","-0.125","","current","جبنة","kg"');
    expect((await reportsApi.csv(day)).content).toContain('"Cheese","0.125","3.00","جبنة","kg"');

    category.name = "Renamed";
    sale.items[1].unit = undefined;
    const legacy = await reportsApi.range(day, day);
    expect(legacy.categories.find(c => c.id === category.id)).toMatchObject({
      name: "Dairy", nameAr: undefined, sales: 13, quantity: null, unit: null,
    });
    sale.items[1].unit = "piece";
    sale.items[1].quantity = 1;
    sale.items[1].unitPrice = 3;
    const comparable = await reportsApi.range(day, day);
    expect(comparable.categories.find(c => c.id === category.id)).toMatchObject({ quantity: 2, unit: "piece", sales: 13 });
  } finally {
    orders.pop();
    products.pop();
    categories.pop();
  }
});
