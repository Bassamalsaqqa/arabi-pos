import { expect, test, type Page } from "@playwright/test";
import { generatedCamera } from "./generatedCamera";
import { base, shop, visit } from "./shop";

test("150 clean delivery lines survive interruptions before the first exception", async ({ page, context, browser, request, baseURL }) => {
  test.setTimeout(240_000);
  const { headers, session } = await shop(request, "blank");
  const create = async (path: string, data: object) => {
    const res = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()).data;
  };
  const supplier = await create("/suppliers", { name: "Ramallah market" });
  const codes = Array.from({ length: 150 }, (_, i) => String(710001 + i));
  for (const [i, barcode] of codes.entries()) {
    const unit = i === 39 ? "kg" : i === 99 ? "liter" : i % 3 === 0 ? "box" : "piece";
    await create("/products", { name: "Lot " + barcode, barcode, unit, price: 5, cost: 2, trackStock: true, stockQty: 0 });
  }
  let tab: Page = page;
  const open = async () => {
    await tab.setViewportSize({ width: 390, height: 844 });
    await visit(tab, session.token, "/purchase-orders");
  };
  const main = () => tab.getByRole("main");
  const button = (name: string) => main().getByRole("button", { name, exact: true });
  const start = () => button("Receive without an order").click();
  const vendor = () => main().getByRole("combobox").first();
  const quantities = () => tab.locator('input[aria-label^="Qty"][aria-label*="Lot "]');
  const costs = () => main().locator('input[aria-label^="Unit cost"][aria-label*="Lot "]');
  await generatedCamera(tab);
  await open();
  await start();
  await vendor().selectOption(supplier.id);
  await button("Scan each item").click();
  for (const [i, code] of codes.entries()) {
    if (i === 0) {
      await button("Scan with camera").click();
      await tab.locator("html").evaluate((el, value) => {
        el.dataset.format = "CODE128";
        el.dataset.code = value;
      }, code);
      await expect(quantities()).toHaveCount(1, { timeout: 10000 });
      await tab.getByRole("button", { name: "Close camera" }).click();
      await quantities().first().fill("3");
      await costs().first().fill("2.25");
    } else {
      await main().getByRole("searchbox").focus();
      await tab.keyboard.press("F9");
      await tab.keyboard.type(code);
      await tab.keyboard.press(i % 2 ? "Tab" : "Enter");
      await expect(quantities()).toHaveCount(i + 1);
      if (i === 39 || i === 99) await quantities().nth(i).fill("500");
    }
    if (![1, 40, 100, 150].includes(i + 1)) continue;
    await expect(button("Review delivery")).toBeEnabled();
    if (i === 0) await tab.reload();
    if (i === 39) {
      await tab.goto("/products");
      await tab.goto("/purchase-orders");
    }
    if (i === 99) {
      await context.setOffline(true);
      await tab.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
      await tab.close();
      await context.setOffline(false);
      // Restart in a fresh context with only persistent profile state. No
      // sessionStorage or document memory from the closed page survives.
      const reopened = await browser.newContext({ baseURL, storageState: await context.storageState() });
      tab = await reopened.newPage();
      await open();
    }
    if (i === 149) await tab.reload();
    await start();
    await expect(vendor()).toHaveValue(supplier.id);
    await expect(quantities()).toHaveCount(i + 1);
    const restored = await quantities().evaluateAll(nodes => nodes.map(node => [(node as HTMLInputElement).value, node.getAttribute("aria-label")]));
    for (const [j, [value, label]] of restored.entries()) {
      expect(label).toContain(codes[j]);
      expect(value).toBe(j === 0 ? "3" : j === 39 || j === 99 ? "500" : "1");
    }
    await expect(costs().first()).toHaveValue("2.25");
    await expect(button("Review delivery")).toBeEnabled();
  }
  const draft = tab.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/purchase-orders"));
  await button("Review delivery").click();
  const order = (await (await draft).json()).data;
  expect(order.items).toHaveLength(150);
  await main().getByRole("checkbox", { name: "Record supplier bill" }).check();
  await main().getByLabel("Invoice number").fill("RM-150");
  await tab.reload();
  await main().getByText(order.orderNumber, { exact: true }).first().click();
  await button("Review delivery").click();
  await expect(main().getByLabel("Invoice number")).toHaveValue("RM-150");
  const endpoint = "/purchase-orders/" + order.id + "/receipts";
  let key: string | null = null;
  await tab.route("**" + endpoint, async route => {
    key = await route.request().headerValue("idempotency-key");
    expect((await route.fetch()).status()).toBe(201);
    await route.abort("failed");
  }, { times: 1 });
  await button("Confirm delivery").click();
  await expect(main().getByRole("alert").filter({ hasText: /confirm this entry/ })).toBeVisible();
  await expect(main().getByLabel("Invoice number")).toBeDisabled();
  await tab.reload();
  await expect(main().getByLabel("Invoice number")).toBeDisabled();
  const posted = tab.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(endpoint));
  await button("Try again").click();
  const result = await posted;
  expect(key).toBeTruthy();
  expect(await result.request().headerValue("idempotency-key")).toBe(key);
  expect(result.status()).toBe(200);
  // 147 whole items plus two half units at 2, plus three cartons at 2.25.
  expect((await result.json()).data.receipts).toMatchObject([{ bill: { remainingAmount: 302.75 } }]);
  await expect(button("Record payment")).toBeVisible();
  const products = (await (await request.get(base + "/products", { headers })).json()).data;
  expect(products).toHaveLength(150);
  const stock = new Map(products.map((p: { barcode: string; stockQty: number }) => [p.barcode, p.stockQty]));
  for (const [i, code] of codes.entries()) expect(stock.get(code)).toBe(i === 0 ? 3 : i === 39 || i === 99 ? 0.5 : 1);
  await tab.goto("/purchase-orders");
  await start();
  await expect(main().getByRole("searchbox")).toBeEnabled();
  await expect(quantities()).toHaveCount(0);
  await expect(vendor()).not.toHaveValue(supplier.id);
  await tab.context().close();
});

test("Arabic receiving warns on denied storage and deliberate discard survives reopening", async ({ page, request }) => {
  const { headers, session } = await shop(request, "blank");
  const response = await request.post(base + "/suppliers", {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { name: "نابلس" },
  });
  const supplier = (await response.json()).data;
  await visit(page, session.token, "/purchase-orders", "ar");
  const main = page.getByRole("main");
  const start = main.getByRole("button", { name: "استلام بلا طلب سابق", exact: true });
  const vendor = main.getByRole("combobox").first();
  await start.click();
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("pos.receiving.v2:")) throw new DOMException("Full", "QuotaExceededError");
      save.call(this, key, value);
    };
  });
  await vendor.selectOption(supplier.id);
  await expect(main.getByText(/أبقِ الصفحة مفتوحة/)).toBeVisible();
  await expect(vendor).toHaveValue(supplier.id);
  // The warning explicitly says to keep the page open. Simulate a fresh session
  // with working storage and verify that no unsaved supplier was claimed.
  await page.reload();
  await start.click();
  await expect(vendor).toBeEnabled();
  await expect(vendor).toHaveValue("");
  await vendor.selectOption(supplier.id);
  await page.reload();
  await start.click();
  await expect(vendor).toHaveValue(supplier.id);
  await main.getByRole("button", { name: /احذف العدّ المحفوظ/ }).click();
  await expect(vendor).toHaveValue("");
  await page.reload();
  await start.click();
  await expect(vendor).toBeEnabled();
  await expect(vendor).toHaveValue("");
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("pos.receiving.v2:")))).toEqual([]);
});

test("a second tab can only replay the original direct draft after a lost creation response", async ({ page, context, request }) => {
  const { headers, session } = await shop(request, "blank");
  const create = async (path: string, data: object) => {
    const res = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(res.status()).toBe(201);
    return (await res.json()).data;
  };
  const supplier = await create("/suppliers", { name: "Market" });
  await create("/products", { name: "Milk", barcode: "009988", price: 4, cost: 2, unit: "piece", trackStock: true, stockQty: 0 });
  const open = async (tab: Page) => {
    await visit(tab, session.token, "/purchase-orders");
    await tab.getByRole("button", { name: "Receive without an order" }).click();
  };
  await open(page);
  await page.getByRole("main").getByRole("combobox").first().selectOption(supplier.id);
  const input = page.getByRole("searchbox");
  await input.fill("009988");
  await input.press("Enter");
  const qty = (tab: Page) => tab.getByRole("textbox", { name: /Qty.*Milk/ });
  await expect(qty(page)).toHaveValue("1");
  // Trigger the same drain as switching to a second browser tab.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const peer = await context.newPage();
  await open(peer);
  await expect(qty(peer)).toHaveValue("1");
  let key: string | null = null;
  let body: string | null = null;
  let orderId = "";
  await page.route("**/purchase-orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    key = await route.request().headerValue("idempotency-key");
    body = route.request().postData();
    const res = await route.fetch();
    expect(res.status()).toBe(201);
    orderId = (await res.json()).data.id;
    await route.abort("failed");
  });
  await page.getByRole("button", { name: "Review delivery" }).click();
  await expect(peer.getByRole("button", { name: "Reload current count" })).toBeVisible();
  await expect(qty(peer)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeEnabled();
  await page.close();
  await peer.getByRole("button", { name: "Reload current count" }).click();
  await expect(qty(peer)).toBeDisabled();
  await expect(peer.getByRole("button", { name: "Scan each item" })).toBeDisabled();
  const reply = peer.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/purchase-orders"));
  await peer.getByRole("button", { name: "Try again", exact: true }).click();
  const replay = await reply;
  expect(key).toBeTruthy();
  expect(await replay.request().headerValue("idempotency-key")).toBe(key);
  expect(replay.request().postData()).toBe(body);
  expect((await replay.json()).data.id).toBe(orderId);
  await expect(peer.getByRole("button", { name: "Confirm delivery" })).toBeEnabled();
  const orders = (await (await request.get(base + "/purchase-orders?summary=1", { headers })).json()).data;
  expect(orders.rows).toMatchObject([{ id: orderId, status: "draft" }]);
});
