import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test(`a late closed-drawer response waits for the recovered receipt to be dismissed · ${locale}`, async ({ request, page }) => {
    const ar = locale === "ar";
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const drawer = await post("/cash-sessions", { openingFloat: 0 });
    await post("/products", { name: "Coffee", nameAr: "قهوة", price: 10, unit: "piece", active: true, trackStock: true, stockQty: 4 });
    await visit(page, session.token, "/pos", locale);
    await page.getByRole("button", { name: /^(Coffee|قهوة) / }).click();
    await page.locator("#cash-received").fill("10");

    const sales: string[] = [];
    let number = "";
    await page.route("**/api/v1/orders", async route => {
      if (route.request().method() !== "POST") return route.continue();
      sales.push(route.request().headers()["idempotency-key"]);
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      number = (await response.json()).data.receiptNumber;
      await route.abort("failed");
    });
    const lostLookup = page.waitForEvent("requestfailed", req => req.url().includes("/orders/checkout-result?"));
    await page.route("**/orders/checkout-result?*", route => route.abort("failed"), { times: 1 });
    await page.locator(".pos-action-primary").click();
    await lostLookup;
    expect(number).toBeTruthy();
    await expect(page.getByRole("button", { name: ar ? "التحقق من البيع" : "Check sale" })).toBeEnabled();

    const path = "/cash-sessions/" + drawer.id;
    const stats = await request.get(base + path + "/stats", { headers });
    expect(stats.ok()).toBeTruthy();
    const { review, orders, expectedCash } = (await stats.json()).data;
    expect([orders, expectedCash]).toEqual([1, 10]);
    expect((await post(path + "/close", { review, closingAmount: 10 })).status).toBe("closed");

    // Let the API answer both reads, but release the empty shift only once the receipt owns focus.
    let release!: () => void;
    const holdShift = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/cash-sessions/current", async route => {
      const response = await route.fetch();
      expect((await response.json()).data).toBeNull();
      await holdShift;
      await route.fulfill({ response });
    });
    const current = page.waitForResponse(response => response.url().endsWith("/cash-sessions/current"));
    const recovered = page.waitForResponse(response => response.url().includes("/orders/checkout-result?"));
    const receipt = page.getByRole("dialog", { name: ar ? "تمّ البيع" : "Sale completed" });
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      expect((await recovered).request().headers()["idempotency-key"]).toBe(sales[0]);
      await expect(receipt.locator("[data-receipt]")).toContainText(number);
      await expect(page.locator(".pos-canvas > p[role=status]")).toHaveCount(1);
    } finally {
      release();
    }
    await current;
    await expect(page.locator(".pos-canvas > p[role=status]")).toHaveCount(0);
    await expect(page.locator('[role="dialog"]')).toHaveCount(1);
    await expect(page.locator("#opening-float")).toHaveCount(0);
    await expect(receipt).toBeVisible();
    await receipt.getByRole("button", { name: ar ? "إغلاق" : "Close", exact: true }).last().click();
    await expect(page.getByRole("dialog", { name: ar ? "افتح الصندوق للبدء" : "Open the till to start" })).toBeVisible();
    expect(sales).toHaveLength(1);
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /\.(pending|accepted)$/.test(key)))).toEqual([]);
  });
}
