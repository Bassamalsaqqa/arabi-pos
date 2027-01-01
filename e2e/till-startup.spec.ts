import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";
import { pause } from "./till";

test("leaving Sell retires the till before a slow catalog can display", async ({ page, request }) => {
  const { session } = await shop(request);
  const shift = pause();
  const catalog = pause();
  const current = page.waitForRequest("**/api/v1/cash-sessions/current");
  await page.route("**/api/v1/cash-sessions/current", async route => {
    await shift.gate;
    await route.continue();
  });
  await page.route("**/ProductsPage*", async route => {
    await catalog.gate;
    await route.continue();
  });
  try {
    await visit(page, session.token, "/pos");
    await current;
    await expect(page.locator(".pos-canvas")).toBeVisible();
    const requested = page.waitForRequest("**/ProductsPage*");
    await page.locator('.shop-rail a[href="/products"]').click();
    await requested;
    shift.release();
    await expect(page.locator(".pos-canvas")).toHaveCount(0);
    await expect(page.locator("#opening-float")).toHaveCount(0);
  } finally {
    shift.release();
    catalog.release();
  }
  await expect(page.getByRole("heading", { name: "Products", level: 1 })).toBeVisible();
});

for (const locale of ["ar", "en"] as const) {
  test(`${locale} first scan waits for the shop and never replays an early F9 scan`, async ({ page, request }) => {
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.ok(), await response.text()).toBeTruthy();
    };
    await post("/products", { name: "Mineral Water", nameAr: "مياه معدنية", barcode: "000003", price: 3,
      unit: "piece", trackStock: true, active: true, stockQty: 100 });
    await post("/cash-sessions", { openingFloat: 0 });

    const store = pause();
    await page.route("**/api/v1/store", async route => {
      await store.gate;
      await route.continue();
    });
    const otherResponses = ["products", "cash-sessions/current", "registers"].map(path =>
      page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/" + path && r.ok()));
    const search = page.locator(".till-products [data-barcode]");
    const lines = page.locator(".till-lines article");
    const water = page.getByRole("button", { name: /^(Mineral Water|مياه معدنية) / });
    try {
      await visit(page, session.token, "/pos", locale);
      await Promise.all(otherResponses);
      await expect(page.locator(".pos-canvas > [role=status]")).toHaveText(locale === "ar" ? "جارٍ التحميل…" : "Loading…");
      await expect(search).toBeHidden();
      await expect(water).toBeHidden();
      await page.keyboard.press("F9");
      await page.keyboard.type("000003");
      await page.keyboard.press("Enter");
      await expect(page.getByText(locale === "ar" ? /لم يُضف الصنف/ : /Item not added/)).toBeVisible();
      // Start a second scan while the store is still blocked, then finish it on the live till.
      await page.keyboard.press("F9");
    } finally {
      store.release();
    }

    await expect(water).toBeVisible();
    await expect(lines).toHaveCount(0);
    await page.keyboard.type("000003");
    await page.keyboard.press("Enter");
    const retry = page.getByText(locale === "ar" ? /امسح.*(?:جديد|أخرى|مجد)|أعد (?:ال)?مسح/ : /scan.*again/i);
    await expect(retry).toBeVisible();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expect(search).toHaveValue("");
    await expect(lines).toHaveCount(0);

    await search.fill("000003");
    await search.press("Enter");
    await expect(page.getByTestId("ticket-lines")).toContainText(locale === "ar" ? "مياه معدنية" : "Mineral Water");
    await expect(page.locator("#cash-received")).toBeEnabled();
    await expect(page.locator(".till-amounts")).toContainText("3.00");
    await expect(lines).toHaveCount(1);
    await expect(lines.getByRole("button", { name: /^(تعديل الكمية|Edit quantity) / })).toHaveText("1");
  });
}
