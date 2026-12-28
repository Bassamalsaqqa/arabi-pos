import { expect, test } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { openFixture } from "./fixture";
import { base, shop, visit } from "./shop";

test.use({ hasTouch: true, viewport: { width: 320, height: 640 } });

for (const locale of ["ar", "en"] as const) {
  test("a new sale unit requires review of the exact imported cost · " + locale, async ({ page, request, baseURL }) => {
    const ar = locale === "ar";
    const { session, headers } = await shop(request, "blank");
    const result = await request.post(base + "/products", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { name: "Tea", nameAr: "شاي", active: true, price: 8, cost: 0.67, trackStock: ar, stockQty: 0,
        lowStockThreshold: 0, unit: "kg", barcode: "00123" },
    });
    expect(result.status()).toBe(201);
    const product = (await result.json()).data;
    // Seed the state of an imported cost without creating a movement that would lock the unit.
    const basis = (cents: number, units: number) => {
      const db = openFixture(baseURL);
      try {
        expect(db.prepare("UPDATE products SET cost_basis_cents = ?, cost_basis_units = ? WHERE id = ? AND store_id = ?")
          .run(cents, units, product.id, product.storeId).changes).toBe(1);
      } finally { db.close(); }
    };
    basis(100, 1500);
    await visit(page, session.token, "/products", locale);
    await page.getByRole("button", { name: ar ? /^شاي/ : /^Tea/ }).tap();
    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true });
    const cost = dialog.locator("#product-cost");
    const unit = dialog.getByRole("combobox", { name: ar ? "وحدة البيع" : "Sale unit", exact: true });
    await unit.selectOption("piece");
    await expect(cost).toBeEmpty();
    await expect(save).toBeDisabled();
    await expect(dialog).toContainText(/1\.00.*1\.5 (kg|كغ)/);
    await cost.fill(ar ? "٠٫٦٧" : "0.67");
    expect(await accessibilityFailures(page)).toEqual([]);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();

    const submit = async (expectedCost: object, value: number | null, status: number) => {
      const reply = page.waitForResponse(r => r.url().endsWith("/products/" + product.id) && r.request().method() === "PATCH");
      await save.tap();
      const response = await reply;
      expect(response.request().postDataJSON()).toEqual({ unit: "piece", expectedSaleUnit: "kg", lowStockThreshold: 0, cost: value, expectedCost });
      expect(response.status()).toBe(status);
    };
    basis(201, 3000);
    await submit({ amountCents: 100, quantityUnits: 1500 }, 0.67, 422);
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: ar ? "عرض التكلفة الحالية" : "Show current cost" }).tap();
    await expect(dialog.getByRole("status")).toContainText(/2\.01.*3 (kg|كغ)/);
    await expect(cost).toHaveValue("0.67");
    await expect(dialog.getByRole("button", { name: ar ? "الإبقاء على التكلفة الحالية" : "Keep current cost" })).toHaveCount(0);
    if (ar) await cost.fill("٠");
    else await dialog.getByRole("switch", { name: "Cost unknown" }).tap();
    await submit({ amountCents: 201, quantityUnits: 3000 }, ar ? 0 : null, 200);
    await expect(dialog).toBeHidden();
    const lookup = await request.get(base + "/products/find-by-code?code=00123", { headers });
    const saved = (await lookup.json()).data;
    expect(saved).toMatchObject({ unit: "piece", cost: ar ? 0 : null });
    expect(saved).not.toHaveProperty("costBasis");
  });
}
