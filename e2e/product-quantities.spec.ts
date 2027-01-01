import { keyboardInset } from "./keyboard";
import { expect, test } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, shop, visit } from "./shop";

test.use({ hasTouch: true, viewport: { width: 360, height: 740 } });

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const increase = ar ? "زيادة" : "Increase";
  const decrease = ar ? "إنقاص" : "Decrease";
  const sale = ar ? "وحدة البيع" : "Sale unit";

  test("a short phone keyboard leaves the duplicate-code warning and actions reachable · " + locale, async ({ page, request }) => {
    const { session, headers } = await shop(request, "blank");
    const existing = await request.post(base + "/products", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { name: "Extra virgin olive oil from Ramallah in a glass bottle", nameAr: "زيت زيتون بلدي من رام الله في زجاجة كبيرة",
        barcode: "001204", price: 25, unit: "piece", active: true, trackStock: true, stockQty: 0 },
    });
    expect(existing.status()).toBe(201);
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/products?new=1", locale);
    const dialog = page.getByRole("dialog");
    const code = dialog.locator("#product-barcode");
    await code.fill("001204");
    const warning = dialog.getByRole("alert");
    await expect(warning).toContainText(ar ? "رام الله" : "Ramallah");
    await keyboardInset(page, 388);
    await expect(code).toBeFocused();
    await expect.poll(() => code.evaluate(el => {
      const { top, bottom } = el.getBoundingClientRect();
      return top >= 0 && bottom <= window.visualViewport!.height;
    })).toBe(true);
    await warning.scrollIntoViewIfNeeded();
    expect(await warning.evaluate(el => el.clientHeight > parseFloat(getComputedStyle(el).lineHeight))).toBe(true);
    const cancel = dialog.getByRole("button", { name: ar ? "إلغاء" : "Cancel", exact: true });
    await cancel.scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true })).toBeDisabled();
    expect(await cancel.evaluate(el => el.getBoundingClientRect().bottom <= window.visualViewport!.height)).toBe(true);
    await cancel.tap();
    await expect(dialog).toBeHidden();
    await keyboardInset(page, 0);
  });

  test("measured opening, threshold and touch correction survive reload · " + locale, async ({ page, request }) => {
    test.setTimeout(90_000); // Two complete create, edit, adjust and reload cycles.
    const { session, headers } = await shop(request, "blank");
    await page.setViewportSize({ width: 1280, height: 720 });
    await visit(page, session.token, "/products", ar ? "en" : "ar");
    await page.getByRole("button", { name: ar ? "العربية" : "English", exact: true }).tap();
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    await page.setViewportSize({ width: 320, height: 568 });
    const dialog = page.getByRole("dialog");
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const save = button(ar ? "حفظ" : "Save");
    const unit = dialog.getByRole("combobox", { name: sale, exact: true });
    const opening = dialog.locator("#product-opening");
    const threshold = dialog.locator("#product-threshold");
    const entryUnit = dialog.getByRole("combobox", { name: ar ? /الكمية الافتتاحية/ : /Opening quantity/ });
    const status = page.getByRole("main").getByRole("combobox", { name: ar ? "الحالة" : "Status" });
    for (const [baseUnit, suffix, name] of [["kg", ar ? "غ" : "g", ar ? "زعتر" : "Thyme"],
      ["liter", ar ? "مل" : "ml", ar ? "زيت" : "Oil"]]) {
      await status.selectOption("active");
      await page.getByRole("button", { name: ar ? "إضافة منتج" : "Add product" }).tap();
      await dialog.getByRole("textbox", { name: ar ? "الاسم" : "Name", exact: true }).fill(name);
      await dialog.locator("#product-price").fill("10");
      await dialog.getByRole("switch", { name: ar ? "تتبع المخزون" : "Track stock" }).tap();
      await unit.selectOption(baseUnit);
      const alertUnit = dialog.getByRole("combobox", { name: ar ? /حد التنبيه/ : /Low-stock threshold/ });
      await expect(entryUnit).toHaveValue("base");
      await expect(alertUnit).toHaveValue("base");
      const amount = baseUnit === "liter" ? "12" : "15";
      await opening.fill(amount);
      await threshold.fill("3");
      await expect(opening).toHaveAccessibleDescription(amount + "000 " + suffix);
      await expect(threshold).toHaveAccessibleDescription("3000 " + suffix);
      await expect(threshold).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByText("3000 " + suffix, { exact: true })).toBeInViewport({ ratio: 1 });
      if (process.env.POS_EVIDENCE_DIR && baseUnit === "liter") {
        await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/opening-" + locale + ".png", animations: "disabled" });
      }
      if (baseUnit === "liter") {
        // Chrome on Android can resize only the visual viewport. Keep
        // the focused field, conversion and both actions above its keyboard.
        await keyboardInset(page, 210);
        const hint = dialog.getByText("3000 " + suffix, { exact: true });
        const cancel = button(ar ? "إلغاء" : "Cancel");
        for (const control of [threshold, hint, cancel, save]) {
          await expect.poll(() => control.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return rect.top >= 0 && rect.bottom <= window.visualViewport!.height
              && el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          })).toBe(true);
        }
        await expect(threshold).toBeFocused();
        await keyboardInset(page, 0);
        await expect(threshold).toHaveValue("3");
        // Short viewports scroll the full dialog instead of its inner fieldset.
        await page.setViewportSize({ width: 683, height: 384 });
        await opening.focus();
        await threshold.focus();
        await expect(threshold).toBeInViewport({ ratio: 1 });
        await expect(dialog.getByText("3000 " + suffix, { exact: true })).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: 320, height: 568 });
      }
      await entryUnit.selectOption("small");
      await expect(opening).toHaveValue(amount + "000");
      await alertUnit.selectOption("small");
      await expect(threshold).toHaveValue("3000");
      await expect(opening).toHaveAccessibleName(new RegExp(" " + suffix + "$"));
      await expect(threshold).toHaveAccessibleName(new RegExp(" " + suffix + "$"));
      await opening.fill(ar ? "٢٥٠" : "250");
      await threshold.fill("125.5");
      await expect(save).toBeDisabled();
      await threshold.fill(ar ? "١٢٥" : "125");
      await entryUnit.selectOption("base");
      await expect(opening).toHaveValue("0.25");
      await expect(threshold).toHaveValue("125");
      await expect(unit).toHaveValue(baseUnit);
      await entryUnit.selectOption("small");
      await expect(opening).toHaveValue("250");
      const created = page.waitForResponse(r => r.url().endsWith("/products") && r.request().method() === "POST");
      await save.tap();
      const product = (await (await created).json()).data;
      expect(product).toMatchObject({ unit: baseUnit, stockQty: 0.25, lowStockThreshold: 0.125 });
      await expect(dialog).toBeHidden();
      await page.reload();
      const edit = page.getByRole("button", { name: new RegExp("^" + name) });
      await edit.tap();
      await expect(unit).toBeDisabled();
      await expect(threshold).toHaveValue("125");
      await expect(threshold).toHaveAccessibleName(new RegExp(" " + suffix + "$"));
      await expect(save).toBeDisabled();
      await button(ar ? "إلغاء" : "Cancel").tap();
      const adjust = page.getByRole("button", { name: new RegExp((ar ? "^تعديل المخزون " : "^Adjust stock ") + name) });
      await expect(adjust).toContainText("250 " + suffix);
      await expect(adjust).not.toContainText(ar ? "منخفض" : "Low");
      await adjust.tap();
      await dialog.getByRole("combobox", { name: ar ? "السبب" : "Reason", exact: true }).selectOption("correction");
      const qty = dialog.locator("#adjust-quantity");
      const preview = dialog.locator('[aria-live="polite"]');
      const correctionUnit = dialog.locator('select:has(option[value="small"])');
      await expect(correctionUnit).toHaveValue("base");
      await correctionUnit.selectOption("small");
      await button(decrease).tap();
      await qty.fill("251");
      await expect(save).toBeDisabled();
      await qty.fill(ar ? "١٢٥" : "125");
      await expect(preview).toContainText("125 " + suffix);
      await button(increase).tap();
      await expect(preview).toContainText("375 " + suffix);
      await qty.fill("-125");
      await expect(button(decrease)).toHaveAttribute("aria-pressed", "true");
      await expect(preview).toContainText("125 " + suffix);
      await button(increase).press("Enter");
      await expect(qty).toHaveValue("125");
      await button(decrease).tap();
      await expect(preview).toContainText("125 " + suffix);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
      const movements = "/products/" + product.id + "/stock-movements";
      const attempts: string[] = [];
      if (baseUnit === "kg") {
        expect(await accessibilityFailures(page)).toEqual([]);
        await page.route("**" + movements, async route => {
          const response = await route.fetch();
          attempts.push(route.request().headers()["idempotency-key"]);
          if (attempts.length === 1) return route.abort("failed");
          return route.fulfill({ response });
        });
      }
      await save.tap();
      if (baseUnit === "kg") {
        await expect(dialog.getByRole("alert")).toBeVisible();
        await page.reload();
        await adjust.tap();
        await expect(button(decrease)).toBeDisabled();
        await expect(button(decrease)).toHaveAttribute("aria-pressed", "true");
        await expect(button(increase)).toBeDisabled();
        await expect(preview).toContainText("—");
        await button(ar ? "حاول مرة أخرى" : "Try again").tap();
      }
      await expect(dialog).toBeHidden();
      if (baseUnit === "kg") {
        expect(attempts[0]).toBeTruthy();
        expect(attempts).toEqual([attempts[0], attempts[0]]);
      }
      await status.selectOption("low");
      await page.reload();
      await expect(status).toHaveValue("low");
      await expect(adjust).toContainText("125 " + suffix);
      await expect(adjust).toContainText(ar ? "منخفض" : "Low");
      const history = await request.get(base + movements, { headers });
      expect((await history.json()).data).toEqual([
        expect.objectContaining({ reason: "correction", delta: -0.125, balanceAfter: 0.125 }),
        expect.objectContaining({ referenceType: "opening", delta: 0.25, balanceAfter: 0.25 }),
      ]);
    }
  });

  test("bulk price and cost changes support touch and signed keyboard entry · " + locale, async ({ page, request }) => {
    const { session, headers } = await shop(request, "blank");
    for (const name of ["Tea", "Mint"]) {
      const created = await request.post(base + "/products", {
        headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
        data: { name, unit: "box", price: 10, cost: 4, active: true, trackStock: true, stockQty: 2 },
      });
      expect(created.status()).toBe(201);
    }
    await visit(page, session.token, "/products", locale);
    for (const name of ["Tea", "Mint"]) await page.getByRole("checkbox", { name }).tap();
    await page.getByRole("button", { name: ar ? "تعديل جماعي" : "Bulk edit" }).tap();
    const dialog = page.getByRole("dialog");
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const save = button(ar ? "حفظ" : "Save");
    const operation = dialog.getByRole("combobox");
    const value = dialog.locator("#bulk-value");
    await operation.selectOption("adjust_cost_percent");
    await value.fill("-25");
    await expect(button(decrease)).toHaveAttribute("aria-pressed", "true");
    await expect(dialog).toContainText("3.00");
    await button(increase).tap();
    await expect(dialog).toContainText("5.00");
    await operation.selectOption("adjust_price_percent");
    await expect(value).toBeEmpty();
    await button(decrease).tap();
    await value.fill("100.01");
    await expect(save).toBeDisabled();
    await value.fill(ar ? "١٠" : "10");
    await expect(dialog).toContainText("10.00");
    await expect(dialog).toContainText("9.00");
    await button(increase).tap();
    await expect(dialog).toContainText("11.00");
    await button(decrease).tap();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    expect(await accessibilityFailures(page)).toEqual([]);
    const posted = page.waitForResponse(r => r.url().endsWith("/products/bulk") && r.request().method() === "PATCH");
    await save.tap();
    const response = await posted;
    expect(response.request().postDataJSON()).toMatchObject({ operation: "adjust_price_percent", value: -10 });
    expect(response.request().headers()["idempotency-key"]).toBeTruthy();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: "9.00" })).toHaveCount(2);
  });
}
