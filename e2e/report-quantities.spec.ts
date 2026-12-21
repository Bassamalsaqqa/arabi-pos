import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openFixture } from "./fixture";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("mixed category sales and negative weights keep their units · " + locale, async ({ page, request, baseURL }) => {
    const ar = locale === "ar";
    const { session, headers } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const reply = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(reply.ok(), await reply.text()).toBeTruthy();
      return (await reply.json()).data;
    };
    const category = await post("/categories", { name: "Dairy", nameAr: "ألبان" });
    const stock = { categoryId: category.id, active: true, trackStock: true, stockQty: 2, productType: "retail_item" };
    const milk = await post("/products", { ...stock, name: "Milk", nameAr: "حليب", unit: "piece", price: 10, cost: 4 });
    const cheese = await post("/products", { ...stock, name: "Cheese", nameAr: "جبنة", unit: "kg", price: 24, cost: 8 });
    const drawer = await post("/cash-sessions", { openingFloat: 0 });
    await post("/orders", {
      cashSessionId: drawer.id, items: [{ productId: milk.id, quantity: 1 }, { productId: cheese.id, quantity: 0.125 }],
      payments: [{ method: "cash", amount: 13, tenderedAmount: 13, changeAmount: 0 }],
    });
    // Normal checkout rejects negative stock. Simulate a legacy balance only in the guarded local fixture.
    const db = openFixture(baseURL);
    try {
      const result = db.prepare("UPDATE products SET stock_qty = -0.125 WHERE id = ? AND stock_qty = 1.875").run(cheese.id);
      expect(result.changes).toBe(1);
    } finally { db.close(); }

    await page.setViewportSize({ width: ar ? 360 : 1280, height: 800 });
    await visit(page, session.token, "/reports", locale);
    const panel = page.getByRole("tabpanel");
    const name = ar ? "جبنة" : "Cheese";
    await expect(panel.getByRole("link", { name })).toContainText(ar ? "125 غ" : "125 g");
    const alert = page.getByRole("link", { name: ar ? /كمية سالبة/ : /Negative stock/ });
    await expect(alert).toContainText(name);
    await expect(alert.locator("bdi.num")).toHaveText(ar ? "-125 غ" : "-125 g");
    await expect(alert.locator("bdi.num")).toHaveAttribute("dir", "ltr");
    await page.getByRole("tab", { name: ar ? "التصنيفات" : "Categories" }).click();
    const dairy = panel.getByRole("link", { name: ar ? /ألبان/ : /Dairy/ });
    await expect(dairy).toContainText("13.00");
    await expect(dairy).not.toContainText(/1\.125|1\.13|1125/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await page.getByRole("button", { name: ar ? "تصدير" : "Export", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: ar ? "ملخص المبيعات" : "Sales summary" }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    expect(csv).toContain("Milk,1,10.00,6.00,حليب,piece");
    expect(csv).toContain("Cheese,0.125,3.00,2.00,جبنة,kg");
    expect(csv).toContain("Dairy,,13.00,8.00,ألبان,\r\n");
    expect(csv).toContain("Cheese,-0.125,");
    expect(csv).toContain(",current,جبنة,kg");
  });
}
