import { expect, test } from "@playwright/test";
import { platform } from "./platform";
import { base, shop } from "./shop";

for (const committed of [true, false]) {
  test("recover a bakery after navigation and reload · " + (committed ? "lost receipt" : "never sent"), async ({ page, request }) => {
    const { tenant, headers } = await shop(request, "blank");
    const path = "/tenants/" + tenant.id;
    await page.setViewportSize({ width: 360, height: 740 });
    const { get } = await platform(page, request, "/tenants?tenant=" + tenant.id + "&tab=branches", committed ? "ar" : "en");
    const attempts: { key: string; body: string | null }[] = [];
    await page.route("**/admin" + path + "/stores", async route => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      attempts.push({ key: req.headers()["idempotency-key"], body: req.postData() });
      if (attempts.length > 1) return route.continue();
      if (committed) expect((await route.fetch()).status()).toBe(201);
      await route.fulfill({ status: 502, json: {} });
    });

    const main = page.getByRole("main");
    const add = main.getByRole("button", { name: /إضافة فرع|Add branch/ });
    const save = main.getByRole("button", { name: /حفظ الفرع|Save branch/ });
    const retry = main.getByRole("button", { name: /حاول مرة أخرى|Try again/ });
    const name = main.locator("#branchName");
    const preset = main.locator("#preset");
    await add.click();
    await name.fill("Bakery");
    await main.locator("#branchAddress").fill("نابلس");
    await preset.selectOption("bakery");
    await save.click();
    await expect(main.getByRole("alert")).toBeVisible();
    await main.locator('nav a[href*="tab=activity"]').click();
    await expect(name).toHaveCount(0);
    await main.locator('nav a[href*="tab=branches"]').click();
    const checkRecovery = async () => {
      await expect(main.getByRole("alert")).toContainText(/المخزون الافتتاحي|opening stock/);
      await expect(name).toHaveValue("Bakery");
      await expect(name).toBeDisabled();
      await expect(main.locator("#branchAddress")).toHaveValue("نابلس");
      await expect(preset).toHaveValue("bakery");
      await expect(preset).toBeDisabled();
      await expect(add).toHaveCount(0);
      await expect(retry).toBeEnabled();
      expect(attempts).toHaveLength(1);
      expect((await get(path)).stores).toHaveLength(committed ? 2 : 1);
    };
    await checkRecovery();
    await page.reload();
    await checkRecovery();
    await retry.click();
    await expect(name).toHaveCount(0);
    await expect(add).toBeEnabled();
    expect(attempts[0].key).toBeTruthy();
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    const { stores } = await get(path);
    expect(stores).toHaveLength(2);
    const branch = stores.find((s: { name: string }) => s.name === "Bakery");
    expect(branch).toMatchObject({ tenantId: tenant.id, address: "نابلس" });
    const audit = () => get("/audit-logs?tenantId=" + tenant.id + "&action=branch.created");
    const events = await audit();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "branch.created", targetType: "store", targetId: branch.id, tenantId: tenant.id });

    const selected = await request.post(base + "/auth/select-store", { headers, data: { storeId: branch.id } });
    expect(selected.ok()).toBe(true);
    const access = { Authorization: "Bearer " + (await selected.json()).data.token };
    const products = (await (await request.get(base + "/products", { headers: access })).json()).data;
    const openings = { "BKY-001": 30, "BKY-100": 24, "BKY-101": 18, "BKY-200": 6 };
    expect(products).toHaveLength(Object.keys(openings).length);
    for (const [sku, quantity] of Object.entries(openings)) {
      const item = products.find((p: { sku: string }) => p.sku === sku);
      expect(item).toMatchObject({ storeId: branch.id, trackStock: true, stockQty: quantity });
      const movements = await request.get(base + "/products/" + item.id + "/stock-movements", { headers: access });
      const rows = (await movements.json()).data;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        storeId: branch.id, productId: item.id, referenceType: "opening", referenceId: item.id,
        reason: "correction", delta: quantity, balanceAfter: quantity,
      });
    }
  });
}

test("a fresh branch can deliberately reuse the name of a confirmed branch", async ({ page, request }) => {
  const { tenant } = await shop(request, "blank");
  const { get } = await platform(page, request, "/tenants?tenant=" + tenant.id + "&tab=branches");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Add branch" }).click();
  await main.locator("#branchName").fill("Ramallah ");
  await main.getByRole("button", { name: "Save branch" }).click();
  await expect(main.locator("#branchName")).toHaveCount(0);
  const { stores } = await get("/tenants/" + tenant.id);
  expect(stores.map((s: { name: string }) => s.name)).toEqual(["Ramallah", "Ramallah"]);
  expect(stores[0].id).not.toBe(stores[1].id);
});
