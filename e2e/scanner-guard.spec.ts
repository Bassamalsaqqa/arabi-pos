import { expect, test } from "@playwright/test";
import { pause, prepare } from "./till";

test("a delayed miss preserves newer search text and focus through twenty queued scans", async ({ page, request }) => {
  const { post, product, stats } = await prepare(request, page);
  const items = [["Black tea", "000017"], ["Green tea", "000023"]] as const;
  for (const [name, barcode] of items) {
    await post("/products", { name, barcode, price: 2, cost: 1, unit: "piece", productType: "retail_item",
      modifierGroupIds: [], active: true, trackStock: true, stockQty: 10, lowStockThreshold: 1, categoryId: product.categoryId });
  }
  await page.reload();
  await expect(page.getByRole("button", { name: /^Green tea/ })).toBeEnabled();
  const search = page.locator(".till-products [data-barcode]");
  const cash = page.locator("#cash-received");
  const pending = pause();
  const lookup = "**/products/find-by-code?matches=1&code=000099";
  await page.route(lookup, async route => {
    await pending.gate;
    await route.continue();
  });
  try {
    const started = page.waitForRequest(lookup);
    await search.fill("000099");
    await search.press("Enter");
    await started;
    await expect(cash).toBeDisabled();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("F9");
      await page.keyboard.type(items[i % 2][1]);
      await page.keyboard.press("Enter");
    }
    await page.keyboard.type("Still");
    await expect(search).toHaveValue("Still");
    await expect(page.locator(".till-lines article")).toHaveCount(1);
  } finally {
    pending.release();
  }
  await expect(page.getByText("No product found for that barcode/code", { exact: true })).toBeVisible();
  await expect(cash).toBeEnabled();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Still");
  const lines = page.locator(".till-lines article");
  await expect(lines).toHaveCount(3);
  await expect(lines).toContainText(["Still water", "Black tea", "Green tea"]);
  await expect(page.locator(".till-amounts")).toContainText("43.00");
  await page.reload();
  await expect(cash).toBeEnabled();
  const saved = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(name => name.endsWith(".counter.draft"))!;
    return JSON.parse(sessionStorage.getItem(key)!).lines;
  });
  expect(saved).toMatchObject([{ quantity: 1 }, ...items.map(([, code]) => ({ quantity: 10, scannedCodes: [code] }))]);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

test("short zero-prefixed scans restore cash and consume Enter or Tab", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  const cash = page.locator("#cash-received");
  await cash.focus();
  await page.keyboard.type("007");
  await page.keyboard.press("Enter");
  await expect(cash).toHaveValue("");
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await expect(page.getByText("Scan in product search. No payment was recorded.")).toBeVisible();

  await page.keyboard.type("07");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("");
  await expect(cash).toBeFocused();

  await cash.fill("10.00");
  await cash.selectText();
  await page.keyboard.type("007");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("10.00");
  await expect(cash).toBeFocused();
  await expect(page.getByTestId("change-due")).toContainText("7.00");
  await page.keyboard.press("F9");
  await page.keyboard.type("10");
  await page.keyboard.press("Tab");
  await expect(page.locator(".till-products [data-barcode]")).toHaveValue("10");
  await expect(cash).toHaveValue("10.00");
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

for (const locale of ["ar", "en"] as const) {
  test(`${locale} a misplaced scan protects cash and leaves Note reachable before and after F2`, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { product, stats } = await prepare(request, page);
    if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();

    const cash = page.getByLabel(ar ? "استلمت" : "Received", { exact: true });
    const name = ar ? "ملاحظة" : "Note";
    const note = page.getByRole("button", { name, exact: true });
    const warning = page.getByText(ar ? "استخدم حقل البحث لمسح الرمز. لم تُسجّل دفعة."
      : "Scan in product search. No payment was recorded.", { exact: true });
    await cash.fill("10.00");
    await cash.selectText();
    await note.hover();
    await page.keyboard.type(product.barcode);
    await page.keyboard.press("Enter");

    await expect(warning).toBeVisible();
    await expect(warning).toBeInViewport({ ratio: 1 });
    // A retrying click could wait out the warning. Hit-test while the pointer is still over Note.
    expect(await note.evaluate(button => {
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    expect(await warning.isVisible()).toBe(true);
    await expect(cash).toHaveValue("10.00");
    await expect(cash).toBeFocused();
    await expect(page.getByTestId("change-due")).toContainText("7.00");

    const search = page.getByRole("textbox", { name: ar ? "امسح الباركود أو ابحث عن منتج" : "Scan or search products" });
    await page.keyboard.press("F2");
    await expect(search).toBeFocused();
    await expect(warning).toBeHidden({ timeout: 1000 });
    await expect(cash).toHaveValue("10.00");

    // Cash locks ticket edits and the fixture has only one unit. Scan it back onto the empty ticket.
    await cash.clear();
    await page.getByRole("button", { name: ar ? "ما استلمت نقد" : "No cash taken" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: ar ? "أكّد عدم استلام نقد" : "Confirm no cash" }).click();
    await page.getByRole("button", { name: ar ? /^حذف Still water/ : /^Delete Still water/ }).click();
    const lines = page.getByTestId("ticket-lines");
    await expect(lines).not.toContainText("Still water");
    await page.keyboard.press("F2");
    await page.keyboard.type(product.barcode);
    await page.keyboard.press("Enter");
    await expect(lines).toContainText("Still water");
    await note.click();
    await expect(page.getByRole("dialog", { name, exact: true }).getByRole("textbox", { name })).toBeVisible();
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });
}

test("cash entry keeps fast amounts, keypad digits and pasted text and allows Tab", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  const cash = page.locator("#cash-received");
  for (const [text, expected] of [["10", "10"], ["100", "100"], ["1.05", "1.05"], ["١٫٠٥", "1.05"]]) {
    await cash.fill("");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect(cash).toHaveValue(expected);
  }
  await cash.fill("1.");
  await page.keyboard.press("End");
  await page.keyboard.type("05");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("1.05");
  await expect(cash).not.toBeFocused();

  await cash.fill("");
  // Chromium maps Shift+Numpad0 to Insert. Send Num Lock digits as keypad events.
  await cash.focus();
  const keypad = await page.context().newCDPSession(page);
  try {
    for (const digit of "1000") {
      const key = { key: digit, code: "Numpad" + digit, isKeypad: true, windowsVirtualKeyCode: 96 + Number(digit) };
      await keypad.send("Input.dispatchKeyEvent", { ...key, type: "keyDown", text: digit });
      await keypad.send("Input.dispatchKeyEvent", { ...key, type: "keyUp" });
    }
  } finally { await keypad.detach(); }
  await expect(cash).toHaveValue("1000");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("1000");
  await expect(cash).not.toBeFocused();

  await cash.fill("007");
  await cash.selectText();
  await page.keyboard.press("ControlOrMeta+c");
  await cash.fill("");
  await page.keyboard.press("ControlOrMeta+v");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("007");
  await expect(cash).not.toBeFocused();
  expect(await stats()).toMatchObject({ orders: 0 });
});

test("F9 isolates a scan in a PIN dialog and an intentional fast PIN still works", async ({ page, request }) => {
  const { post } = await prepare(request, page);
  await post("/users", { username: "rana", name: "Rana", password: "new-login-test", pin: "0123", role: "cashier" });
  await page.getByTitle("Switch employee").click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#staff-choice").selectOption({ label: "Rana · rana" });
  const pin = dialog.locator("#staff-pin");
  await pin.focus();
  await page.keyboard.press("F9");
  await page.keyboard.type("0123");
  await page.keyboard.press("Enter");
  await expect(pin).toHaveValue("");
  await page.keyboard.type("0123");
  await page.keyboard.press("Tab");
  await expect(pin).toHaveValue("0123");
  await expect(dialog.getByRole("button", { name: "Confirm" })).toBeFocused();
});
