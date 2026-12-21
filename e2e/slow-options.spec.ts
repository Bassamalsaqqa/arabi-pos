import { expect, test } from "@playwright/test";
import { pause, prepare } from "./till";

test("slow options retain the Arabic till's scan order through cancellation and retry", async ({ page, request }) => {
  const { product, post, stats } = await prepare(request, page);
  const milk = await post("/modifier-groups", { name: "Milk", nameAr: "حليب", selectionType: "single",
    required: true, minSelect: 1, maxSelect: 1, options: [
      { name: "Oat milk", nameAr: "حليب الشوفان", priceDelta: 0.25 },
      { name: "Whole milk", nameAr: "حليب كامل الدسم", priceDelta: 0 },
    ] });
  const create = (name: string, nameAr: string, barcode: string, price: number, modifierGroupIds: string[]) =>
    post("/products", { name, nameAr, barcode, price, modifierGroupIds, categoryId: product.categoryId,
      unit: "piece", active: true, trackStock: true, stockQty: 4 });
  await create("Fresh coffee", "قهوة طازجة", "005507", 8, [milk.id]);
  await create("Fresh tea", "شاي طازج", "005508", 5, [milk.id]);
  await create("Fresh bread", "خبز طازج", "005509", 2, []);

  const groups = pause();
  let fail = true;
  await page.route("**/api/v1/modifier-groups", async route => {
    await groups.gate;
    if (fail) return route.fulfill({ status: 503, json: { message: "Unavailable" } });
    await route.continue();
  });
  const coffee = page.getByRole("dialog", { name: "قهوة طازجة" });
  const lines = page.locator(".till-lines article");
  const input = page.locator(".till-products [data-barcode]");
  try {
    await page.evaluate(() => localStorage.setItem("pos.locale", "ar"));
    await page.reload();
    await page.getByRole("button", { name: /^خبز طازج/ }).click();
    await expect(lines).toHaveCount(2);
    await page.getByRole("button", { name: /^قهوة طازجة/ }).click();
    await expect(coffee.getByRole("status")).toHaveText("جارٍ التحميل…");
    await coffee.getByRole("button", { name: "إلغاء" }).click();
    await expect(coffee).toHaveCount(0);
    await input.fill("٠٠٥٥٠٧");
    await input.press("Enter");
    await expect(coffee.getByRole("status")).toHaveText("جارٍ التحميل…");
    await page.keyboard.press("F9");
    await page.keyboard.type("005508");
    await page.keyboard.press("Enter");
    await page.keyboard.press("F8");
    await expect(lines).toHaveCount(2);
    await expect(page.locator("#cash-received")).toBeDisabled();
  } finally {
    groups.release();
  }

  await expect(coffee.getByRole("alert")).toContainText("تعذّر تحميل البيانات");
  fail = false;
  await coffee.getByRole("button", { name: "حاول مرة أخرى" }).click();
  const add = page.getByRole("dialog").getByRole("button", { name: /إضافة للفاتورة/ });
  await expect(add).toBeDisabled();
  await expect(lines).toHaveCount(2);
  await coffee.getByRole("button", { name: /حليب الشوفان/ }).click();
  await add.click();
  const tea = page.getByRole("dialog", { name: "شاي طازج" });
  await expect(tea).toBeVisible();
  await expect(add).toBeDisabled();
  await expect(lines).toHaveCount(3);
  await tea.getByRole("button", { name: /حليب كامل الدسم/ }).click();
  await add.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(page.locator("#cash-received")).toBeEnabled();
  await expect(lines).toHaveCount(4);
  await expect(lines).toContainText([/Still water/, /خبز طازج/, /قهوة طازجة.*حليب الشوفان/, /شاي طازج.*حليب كامل الدسم/]);
  await expect(page.locator(".till-amounts")).toContainText("18.25");
  expect(await stats()).toMatchObject({ orders: 0 });
});

test("reconnecting preserves the Arabic till's required choice and weight until confirmation", async ({ page, request }) => {
  const { product, post } = await prepare(request, page);
  const grind = await post("/modifier-groups", { name: "Grind", nameAr: "الطحن", selectionType: "single",
    required: true, minSelect: 1, maxSelect: 1, options: [
      { name: "Coarse", nameAr: "خشن", priceDelta: 0 }, { name: "Fine", nameAr: "ناعم", priceDelta: 0 },
    ] });
  await post("/products", { name: "Fresh coffee", nameAr: "قهوة طازجة", price: 24, categoryId: product.categoryId,
    unit: "kg", active: true, trackStock: true, stockQty: 4, modifierGroupIds: [grind.id] });
  await page.evaluate(() => localStorage.setItem("pos.locale", "ar"));
  await page.reload();
  await page.getByRole("button", { name: /^قهوة طازجة/ }).click();
  const coffee = page.getByRole("dialog", { name: "قهوة طازجة" });
  const weight = coffee.locator("#measured-quantity");
  const fine = coffee.getByRole("button", { name: "ناعم" });
  const add = coffee.getByRole("button", { name: /إضافة للفاتورة/ });
  const lines = page.locator(".till-lines article");
  await weight.fill("٠٫٢٥");
  await expect(add).toBeDisabled();
  await fine.click();
  await expect(add).toBeEnabled();

  const expectDraft = async () => {
    await expect(fine).toHaveAttribute("aria-pressed", "true");
    await expect(weight).toHaveValue("0.25");
    await expect(lines).toHaveCount(1);
  };
  const groups = pause();
  const endpoint = "**/api/v1/modifier-groups";
  let unavailable = true;
  await page.route(endpoint, async route => {
    await groups.gate;
    if (unavailable) return route.fulfill({ status: 503, json: { message: "Unavailable" } });
    // A new label proves the dialog rendered the response with the same option IDs.
    await route.fulfill({ json: { data: [{ ...grind, nameAr: "درجة الطحن" }] } });
  });
  try {
    // Age the cached groups past SessionQueries' 30s stale time without running interval timers.
    await page.clock.setFixedTime(await page.evaluate(() => Date.now() + 31_000));
    const refresh = page.waitForRequest(endpoint, { timeout: 5_000 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
    });
    await refresh;
    await expect(add).toBeDisabled();
    await expectDraft();
  } finally {
    groups.release();
  }
  await expect(coffee.getByRole("alert")).toContainText("تعذّر تحميل البيانات");
  await expectDraft();
  unavailable = false;
  await coffee.getByRole("button", { name: "حاول مرة أخرى" }).click();
  await expect(coffee).toContainText("درجة الطحن");
  await expectDraft();
  await add.click();
  await expect(lines).toHaveCount(2);
  await expect(lines.last()).toContainText(/قهوة طازجة.*ناعم.*250 غ/);
});
