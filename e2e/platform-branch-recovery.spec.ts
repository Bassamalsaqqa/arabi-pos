import { expect, test, type APIRequestContext } from "@playwright/test";
import { platform } from "./platform";
import { base, bearer, practiceShop, shop } from "./shop";

async function selectBranch(request: APIRequestContext, headers: ReturnType<typeof bearer>, storeId: string) {
  const selected = await request.post(base + "/auth/select-store", { headers, data: { storeId } });
  expect(selected.ok()).toBe(true);
  const session = (await selected.json()).data;
  expect(session.selectedStore.id).toBe(storeId);
  return bearer(session.token);
}

for (const locale of ["en", "ar"] as const) {
  test("a real branch starts empty with no sample choices · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { tenant, headers } = await shop(request, "blank");
    const path = "/tenants/" + tenant.id;
    if (ar) await page.setViewportSize({ width: 360, height: 740 });
    const { get } = await platform(page, request, "/tenants?tenant=" + tenant.id + "&tab=branches", locale);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: ar ? "إضافة فرع" : "Add branch" }).click();
    await main.locator("#branchName").fill("Jenin");
    await expect(main.locator("#preset")).toHaveCount(0);
    await expect(main.getByText(ar ? "يبدأ فارغًا" : "Starts empty")).toBeVisible();
    const creating = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(path + "/stores"));
    await main.getByRole("button", { name: ar ? "حفظ الفرع" : "Save branch" }).click();
    const response = await creating;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON().preset ?? "blank").toBe("blank");
    await expect(main.locator("#branchName")).toHaveCount(0);
    const branch = (await response.json()).data;
    const company = await get(path);
    expect(company.tenant).toMatchObject({ isPractice: false, storesCount: 2, productsCount: 0 });
    expect(company.stores).toContainEqual(expect.objectContaining({ id: branch.id, name: "Jenin" }));
    const access = await selectBranch(request, headers, branch.id);
    for (const resource of ["/categories", "/products?active=all"]) {
      const result = await request.get(base + resource, { headers: access });
      expect(result.status()).toBe(200);
      expect((await result.json()).data).toEqual([]);
    }
  });
}

for (const scenario of ["lost receipt", "never sent", "owner edited after lost receipt"]) {
  test("recover a bakery after navigation and reload · " + scenario, async ({ page, request }) => {
    const committed = scenario !== "never sent";
    const edited = scenario === "owner edited after lost receipt";
    const { tenant, headers } = await practiceShop(request, "cafe");
    let createdId: string | undefined;
    const path = "/tenants/" + tenant.id;
    await page.setViewportSize({ width: 360, height: 740 });
    const { get } = await platform(page, request, "/tenants?tenant=" + tenant.id + "&tab=branches", committed ? "ar" : "en");
    const attempts: { key: string; body: string | null }[] = [];
    await page.route("**/admin" + path + "/stores", async route => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      attempts.push({ key: req.headers()["idempotency-key"], body: req.postData() });
      if (attempts.length > 1) return route.continue();
      if (committed) {
        const response = await route.fetch();
        expect(response.status()).toBe(201);
        createdId = (await response.json()).data.id;
      }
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
    await expect(preset).toHaveValue("blank");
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

    const edits = { name: "New bakery", nameAr: "مخبز البلد", address: "جنين", phone: "555-0102", businessType: "Cafe" };
    let ownerAccess: ReturnType<typeof bearer> | undefined;
    if (edited) {
      if (!createdId) throw new Error("Missing branch ID in the lost response");
      ownerAccess = await selectBranch(request, headers, createdId);
      const update = await request.patch(base + "/store", { headers: ownerAccess, data: edits });
      expect(update.ok()).toBe(true);
      expect((await update.json()).data).toMatchObject({ id: createdId, ...edits });
    }
    await retry.click();
    await expect(name).toHaveCount(0);
    await expect(add).toBeEnabled();
    expect(attempts[0].key).toBeTruthy();
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    const { stores } = await get(path);
    expect(stores).toHaveLength(2);
    const branch = stores.find((s: { name: string }) => s.name === (edited ? edits.name : "Bakery"));
    expect(branch).toMatchObject({ tenantId: tenant.id, ...(edited ? edits : { address: "نابلس" }) });
    if (committed) expect(branch.id).toBe(createdId);
    if (edited) await expect(main.getByRole("heading", { name: edits.nameAr })).toBeVisible();
    const audit = () => get("/audit-logs?tenantId=" + tenant.id + "&action=branch.created");
    const events = await audit();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "branch.created", targetType: "store", targetId: branch.id, tenantId: tenant.id });

    expect(events[0].after).toMatchObject({ name: "Bakery" });
    expect(JSON.stringify(events)).not.toContain(attempts[0].key);
    expect(JSON.stringify(events)).not.toContain("نابلس");
    const access = ownerAccess ?? await selectBranch(request, headers, branch.id);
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
