import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("a lost restock reply keeps the same note and movement after reopening · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    const { session, headers } = await shop(request, "blank");
    const created = await request.post(base + "/products", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { name: "Mint", nameAr: "نعناع", unit: "piece", price: 3, active: true, trackStock: true, stockQty: 0 },
    });
    expect(created.status()).toBe(201);
    const product = (await created.json()).data;
    const url = base + "/products/" + product.id;
    const path = url + "/stock-movements";
    const attempts: { key: string; body: unknown; status: number; id: string }[] = [];
    await page.route("**/products/" + product.id + "/stock-movements", async route => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      // Let Laravel commit before dropping only the first reply.
      const response = await route.fetch();
      attempts.push({ key: req.headers()["idempotency-key"], body: req.postDataJSON(),
        status: response.status(), id: (await response.json()).data?.id });
      if (attempts.length === 1) return route.abort("failed");
      return route.fulfill({ response });
    });

    await visit(page, session.token, "/products", locale);
    const adjust = page.getByRole("button", { name: ar ? /^تعديل المخزون نعناع/ : /^Adjust stock Mint/ });
    await adjust.click();
    const dialog = page.getByRole("dialog");
    const quantity = dialog.locator("#adjust-quantity");
    const reason = dialog.getByRole("combobox");
    const note = dialog.getByRole("textbox", { name: ar ? "ملاحظة" : "Note", exact: true });
    const original = ar ? "دفعة الصباح" : "Morning delivery";
    await quantity.fill(ar ? "٢" : "2");
    await note.fill(original);
    await dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true }).click();
    const warning = dialog.getByRole("alert");
    await expect(warning).toContainText(ar ? "لم يتأكد الحفظ" : "Save unconfirmed");
    expect(attempts).toEqual([{ status: 201, id: expect.any(String), key: expect.stringMatching(/.+/),
      body: { delta: 2, expectedSaleUnit: "piece", reason: "restock", note: original } }]);
    await expect(note).toBeDisabled();
    await expect(quantity).toBeDisabled();
    await expect(reason).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await adjust.click();
    await expect(warning).toBeVisible();
    await expect(note).toBeDisabled();
    await expect(note).toHaveValue(original);
    await expect(quantity).toHaveValue("2");
    await expect(reason).toHaveValue("restock");
    const retry = dialog.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again" });
    // A reload loses the tab's memory. Restore the exact request without manual re-entry.
    if (!ar) {
      await page.reload();
      await adjust.click();
      await expect(note).toHaveValue(original);
      await expect(note).toBeDisabled();
      await expect(quantity).toHaveValue("2");
      expect(attempts).toHaveLength(1);
    }
    await retry.click();
    await expect(dialog).toBeHidden();
    expect(attempts).toEqual([attempts[0], { ...attempts[0], status: 200 }]);
    const history = await request.get(path, { headers });
    expect((await history.json()).data).toEqual([expect.objectContaining({
      id: attempts[0].id, reason: "restock", note: original, delta: 2, balanceAfter: 2,
    })]);
    const balance = await request.get(url + "/stock-balance", { headers });
    expect((await balance.json()).data.stockQty).toBe(2);
    await adjust.click();
    await expect(note).toBeEditable();
    await expect(note).toHaveValue("");
  });
}

test("a change of sale unit invalidates open stock and price previews even at the same price", async ({ page, request }) => {
  const { session, headers } = await shop(request, "blank");
  const created = await request.post(base + "/products", {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    data: { name: "Olive oil", unit: "kg", price: 10, active: true, trackStock: true, stockQty: 0 },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).data;
  const change = async (expectedSaleUnit: string, unit: string) => {
    const response = await request.patch(base + "/products/" + id, {
      headers, data: { unit, expectedSaleUnit, lowStockThreshold: 0 },
    });
    expect(response.status()).toBe(200);
  };
  await visit(page, session.token, "/products");
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const reject = async () => {
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("A product changed");
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  await page.getByRole("button", { name: /^Adjust stock Olive oil/ }).click();
  await dialog.locator("#adjust-quantity").fill("12");
  await change("kg", "liter");
  await reject();
  await page.getByRole("checkbox", { name: "Olive oil" }).check();
  await page.getByRole("button", { name: "Bulk edit" }).click();
  await expect(dialog).toContainText("Liter");
  await dialog.locator("#bulk-value").fill("15");
  await change("liter", "kg");
  await reject();
  const response = await request.get(base + "/products", { headers });
  expect((await response.json()).data).toMatchObject([{ unit: "kg", price: 10, stockQty: 0 }]);
});
