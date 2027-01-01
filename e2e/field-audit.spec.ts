import { expect, test } from "@playwright/test";
import { platform } from "./platform";
import { base, shop, visit } from "./shop";

const screens = [[320, 568], [390, 844], [568, 320], [768, 1024], [1024, 600], [1024, 768], [1366, 768], [1920, 1080]];

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  test.describe(locale + " field checks", () => {
    test.use({ hasTouch: true, reducedMotion: "reduce" });
    test("admin sees the owner's measured opening stock addition on return", async ({ page, context, request }) => {
      test.setTimeout(60_000);
      const { session, headers, tenant } = await shop(request, "blank");
      await platform(page, request, "/tenants?tenant=" + tenant.id + "&tab=branches", locale);
      const count = page.locator("dl[aria-busy] bdi.num").last();
      await expect(count).toHaveText(/^0 \/ /);
      const owner = await context.newPage();
      await owner.setViewportSize({ width: 390, height: 844 });
      await visit(owner, session.token, "/products?new=1", locale);
      const dialog = owner.getByRole("dialog");
      await dialog.getByRole("textbox", { name: ar ? "الاسم" : "Name", exact: true }).fill(ar ? "زيت زيتون" : "Jericho dates");
      await dialog.locator("#product-price").fill(ar ? "٢٥٫٥٠" : "12.50");
      await dialog.getByRole("switch", { name: ar ? "تتبع المخزون" : "Track stock" }).tap();
      const unit = ar ? "liter" : "kg";
      await dialog.getByRole("combobox", { name: ar ? "وحدة البيع" : "Sale unit", exact: true }).selectOption(unit);
      await dialog.locator("#product-cost").fill(ar ? "١٦٫٤٠" : "8.24");
      await dialog.locator("#product-opening").fill(ar ? "١٢" : "15");
      await dialog.locator("#product-threshold").fill(ar ? "٣" : "3");
      const created = owner.waitForResponse(r => r.url().endsWith("/products") && r.request().method() === "POST");
      await dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true }).tap();
      expect((await created).status()).toBe(201);
      await expect(dialog).toBeHidden();
      const rows = await request.get(base + "/products", { headers });
      expect((await rows.json()).data).toMatchObject([{
        unit, stockQty: ar ? 12 : 15, lowStockThreshold: 3, cost: ar ? 16.4 : 8.24,
      }]);
      await owner.close();
      // Headless engines do not consistently deliver OS window focus.
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(count).toHaveText(/^1 \/ /);
      await expect(page.locator("dl[aria-busy]")).toHaveAttribute("aria-busy", "false");
    });

    test("rotate a populated till and finish one exact sale", async ({ page, request, browserName }) => {
      test.setTimeout(90_000);
      const { session, headers } = await shop(request, "blank");
      const post = async (path: string, data: object) => {
        const res = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
        expect(res.status()).toBe(201);
      };
      await post("/cash-sessions", { openingFloat: 0 });
      await post("/products", { name: "Jerusalem sesame bread · Ramallah bakery", nameAr: "كعك القدس بالسمسم · مخبز رام الله",
        sku: "BREAD-101", price: 3, cost: 1, unit: "piece", active: true, trackStock: true, stockQty: 9 });
      await visit(page, session.token, "/pos", locale);
      const product = page.locator(".till-grid > div > button:first-child").first();
      await expect(product).toContainText(ar ? "كعك القدس" : "Jerusalem");
      await product.tap();
      await expect(product.locator(".till-quantity")).toHaveText(/1/);
      for (const [width, height] of screens) {
        await page.setViewportSize({ width, height });
        for (const scale of [100, 200]) {
          const dark = (scale === 200) !== ar;
          await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
          await page.evaluate(async pct => {
            document.documentElement.style.fontSize = pct + "%";
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          }, scale);
          await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
          await expect(product).toBeVisible();
          const box = await product.boundingBox();
          expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
          if (process.env.POS_EVIDENCE_DIR && ((width === 390 && scale === 100) || (width === 1366 && scale === 200))) {
            await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + [browserName, locale, width, scale].join("-") + ".png", animations: "disabled" });
          }
        }
      }
      // On the wide till one tap holds and two resume. No payment before Finish.
      await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
      await page.getByRole("button", { name: ar ? "تعليق" : "Hold", exact: true }).click();
      await expect(product.locator(".till-quantity")).toHaveCount(0);
      await page.getByRole("button", { name: ar ? /المعلّقة/ : /Resume/ }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: ar ? "المعلّقة" : "Resume", exact: true }).click();
      await expect(product.locator(".till-quantity")).toHaveText(/1/);
      const finish = page.locator(".pos-action-primary");
      await expect(finish).toBeDisabled();
      await page.locator(".cash-chip").first().tap();
      await expect(finish).toBeEnabled();
      const get = async (path: string) => (await (await request.get(base + path, { headers })).json()).data;
      expect(await get("/orders")).toEqual([]);
      const posted = page.waitForResponse(response => response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/v1/orders");
      await finish.tap();
      expect((await posted).status()).toBe(201);
      await expect(page.locator("[data-receipt]")).toContainText("3.00");
      expect(await get("/orders")).toMatchObject([{ total: 3, payments: [{ method: "cash", amount: 3, changeAmount: 0 }] }]);
      expect(await get("/held-orders")).toEqual([]);
      expect(await get("/products")).toMatchObject([{ stockQty: 8 }]);
    });
  });
}
