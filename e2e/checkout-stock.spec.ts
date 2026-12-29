import { expect, test } from "@playwright/test";
import { base, bearer, visit } from "./shop";
import { pause, prepare } from "./till";

test("the second till sells the last unit and immediately stops offering it without reloading the catalogue", async ({
  request, page, browser, baseURL,
}) => {
  const { owner, product, post, stats, headers } = await prepare(request, page);
  await post("/products/" + product.id + "/stock-movements", { delta: 1, reason: "restock" });
  const other = await browser.newContext({ baseURL });
  try {
    const second = await other.newPage();
    const stations = [page, second];
    const reloads: string[] = [];
    for (const [i, station] of stations.entries()) {
      const employee = { username: "seller" + i, password: "cashier-example-975" };
      await post("/users", { ...employee, name: "Cashier " + i, role: "cashier" });
      const register = await post("/registers", { name: "Till " + i, code: "T" + i });
      const login = await post("/auth/login", { ...employee, companyCode: owner.companyCode });
      const selected = await request.post(base + "/registers/select", {
        headers: bearer(login.token), data: { registerId: register.id },
      });
      expect(selected.ok(), await selected.text()).toBeTruthy();
      const initial = station.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/products" && r.request().method() === "GET");
      await visit(station, login.token, "/pos");
      expect((await (await initial).json()).data).toContainEqual(expect.objectContaining({ id: product.id, stockQty: 2 }));
      await station.getByRole("button", { name: /^Still water/ }).click();
      await station.locator("#cash-received").fill("3");
      station.on("request", r => {
        if (r.method() === "GET" && new URL(r.url()).pathname === "/api/v1/products") reloads.push(r.url());
      });
    }

    for (const station of stations) {
      const posted = station.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
      await station.locator(".pos-action-primary").click();
      expect((await posted).status()).toBe(201);
      await expect(station.locator("[data-receipt]")).toBeVisible();
      await station.keyboard.press("Escape");
      await expect(station.getByRole("dialog")).toBeHidden();
      if (station === page) {
        const firstWater = page.getByRole("button", { name: /^Still water/ });
        await expect(firstWater).toBeEnabled();
        await expect(firstWater).toContainText("Low stock · 1");
      }
    }
    expect(await stats()).toMatchObject({ orders: 2, totalSales: 6, expectedCash: 6 });
    const lookup = await request.get(base + "/products/find-by-code?code=003300", { headers });
    expect((await lookup.json()).data).toMatchObject({ id: product.id, stockQty: 0 });
    const water = second.getByRole("button", { name: /^Still water/ });
    await expect(water).toContainText("Out of stock");
    await expect(water).toBeDisabled();
    expect(reloads).toEqual([]);
  } finally {
    await other.close();
  }
});

for (const locale of ["en", "ar"] as const) {
  test(`a rejected last unit requires the full tender back on the till and phone · ${locale}`, async ({ request, page }) => {
    const { product, post, stats } = await prepare(request, page);
    const ar = locale === "ar";
    if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
    const cash = page.locator("#cash-received");
    await cash.fill(ar ? "١٠٫٠٠" : "10.00");
    await expect(page.getByTestId("change-due")).toContainText("7.00");
    await post("/products/" + product.id + "/stock-movements", { delta: -1, reason: "damage" });
    const response = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
    await page.locator(".pos-action-primary").click();
    expect((await response).status()).toBe(422);

    const amounts = page.locator(".till-amounts");
    const clear = page.getByRole("button", { name: ar ? "أعد النقد للزبون وامسح المبلغ" : "Return cash and clear the amount" });
    const review = page.getByRole("alert").filter({ hasText: ar ? "تغيّر السعر أو التوفّر" : "A price or availability changed" });
    await expect(review).toContainText(ar ? "أعد النقد للزبون أولًا" : "Return the cash to the customer");
    expect(await page.locator('[data-sonner-toast][data-type="error"]').count()).toBe(0);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 720 });
      await expect(clear).toBeEnabled();
      await expect(review).toBeInViewport({ ratio: 1 });
      await expect(amounts).toContainText(ar ? "أعد المبلغ كاملًا" : "Return the full amount");
      await expect(amounts).toContainText("10.00");
      await expect(amounts).not.toContainText(/7\.00|Change to give|Amount due|رجّع للزبون|المطلوب/);
      await expect(page.getByTestId("change-due")).toHaveCount(0);
      await expect(amounts).toBeInViewport({ ratio: 1 });
      await expect(clear).toBeInViewport({ ratio: 1 });
      await expect(cash).toHaveValue("10.00");
      await expect(cash).toBeDisabled();
      await expect(page.locator(".pos-action-primary")).toBeDisabled();
    }
    if (process.env.POS_EVIDENCE_DIR) {
      await page.screenshot({ path: `${process.env.POS_EVIDENCE_DIR}/last-unit-phone-${locale}.png`, animations: "disabled" });
    }
    await clear.click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("10.00");
    await page.keyboard.press("Escape");
    await expect(confirm).toBeVisible();
    await expect(cash).toHaveValue("10.00");
    await confirm.getByRole("button", { name: ar ? "النقد لسه معي" : "I still have the cash" }).click();
    await expect(confirm).toBeHidden();
    await expect(cash).toHaveValue("10.00");
    await clear.click();
    await page.reload();
    await expect(confirm).toContainText("10.00");
    await expect(page.locator(".pos-action-primary")).toBeDisabled();
    if (process.env.POS_EVIDENCE_DIR) {
      await page.screenshot({ path: `${process.env.POS_EVIDENCE_DIR}/cash-reload-${locale}.png`, animations: "disabled" });
    }
    await confirm.getByRole("button", { name: ar ? "أعدتُ النقد" : "Cash returned" }).click();
    await expect(cash).toHaveValue("");
    await expect(clear).toHaveCount(0);
    await expect(amounts).not.toContainText("10.00");
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });
}

test("a missing sale reply and depleted stock never instruct a cash return", async ({ request, page }) => {
  const { product, post } = await prepare(request, page);
  const checkPending = async () => {
    await expect(page.locator("#cash-received")).toHaveValue("10.00");
    await expect(page.locator("#cash-received")).toBeDisabled();
    await expect(page.locator(".pos-canvas")).not.toContainText(/Return the cash|Return cash|Return the full amount|Change to give/);
    await expect(page.getByTestId("change-due")).toHaveCount(0);
  };
  await page.locator("#cash-received").fill("10.00");
  const sale = pause();
  await page.route("**/api/v1/orders", async route => {
    await sale.gate;
    await route.abort("failed");
  }, { times: 1 });
  try {
    await page.locator(".pos-action-primary").click();
    await checkPending();
  } finally {
    sale.release();
  }
  await expect(page.getByRole("dialog")).toContainText("Sale awaiting confirmation");
  await post("/products/" + product.id + "/stock-movements", { delta: -1, reason: "damage" });
  await page.reload();
  await expect(page.getByRole("dialog")).toContainText("Sale awaiting confirmation");
  await expect(page.locator(".till-grid")).toContainText("Out of stock");
  await checkPending();
});

test("a stock rejection remains clear if stock is replenished before the response arrives", async ({ page, request }) => {
  const { product, post, stats } = await prepare(request, page);
  const cash = page.locator("#cash-received");
  await cash.fill("10.00");
  const stock = "/products/" + product.id + "/stock-movements";
  await post(stock, { delta: -1, reason: "damage" });
  await page.route("**/api/v1/orders", async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(422);
    await post(stock, { delta: 1, reason: "restock" });
    await route.fulfill({ response });
  }, { times: 1 });
  const complete = page.locator(".pos-action-primary");
  await complete.click();
  const warning = page.getByRole("alert").filter({ hasText: "Stock changed. The sale was not recorded." });
  await expect(warning).toBeVisible();
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);
  await expect(cash).toHaveValue("10.00");
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  await complete.click();
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  await expect(warning).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
});
