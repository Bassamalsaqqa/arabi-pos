import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("owner sees stock losses with and without sales · " + locale, async ({ page, request }) => {
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const product = await post("/products", { name: "Bread", nameAr: "كعك", price: 3.5, cost: 1.25,
      unit: "piece", trackStock: true, stockQty: 18 });
    await post("/products/" + product.id + "/stock-movements", { delta: -1, reason: "damage" });
    await post("/products/" + product.id + "/stock-movements", { delta: -2, reason: "waste", note: "Expired" });
    await page.setViewportSize({ width: 360, height: 740 });
    const ar = locale === "ar";
    const profit = page.getByRole("region", { name: ar ? "الربح التقديري" : "Estimated profit", exact: true });
    const row = (label: string) => profit.getByRole("listitem").filter({ has: page.getByText(label, { exact: true }) });
    const losses = row(ar ? "صافي خسائر المخزون" : "Net inventory losses");
    const result = row(ar ? "الربح التقديري بعد خسائر المخزون والمصروفات" : "Estimated profit after inventory losses and expenses");
    await visit(page, session.token, "/reports", locale);
    await expect(losses).toContainText("3.75");
    await expect(result).toContainText(/-.*3\.75/);
    const drawer = await post("/cash-sessions", { openingFloat: 0 });
    await post("/orders", { items: [{ productId: product.id, quantity: 5, modifiers: [] }], cashSessionId: drawer.id,
      payments: [{ method: "cash", amount: 17.5, tenderedAmount: 17.5, changeAmount: 0 }] });
    for (const path of ["/", "/reports"]) {
      await page.goto(path);
      await expect(row(ar ? "مجمل الربح التقديري" : "Estimated gross profit")).toContainText("11.25");
      await expect(losses).toContainText("3.75");
      await expect(result).toContainText("7.50");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
    if (process.env.POS_EVIDENCE_DIR) await profit.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/profit-" + locale + ".png" });
    await profit.getByText(ar ? "كيف حُسب الربح؟" : "How is profit calculated?").click();
    await expect(profit.getByText(ar ? /دفعات الموردين/ : /Supplier payments do not/)).toBeVisible();
    await post("/expenses", { paymentMethod: "cash", category: "Utilities", amount: 2, cashSessionId: drawer.id });
    await page.reload();
    await expect(row(ar ? "المصروفات" : "Expenses")).toContainText("2.00");
    await expect(result).toContainText("5.50");
  });
}
