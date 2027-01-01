import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, menu as menuOrigin, shop } from "./shop";

const publicSite = menuOrigin + "/";
const settings = base + "/store/online-menu";

async function menuFixture(request: APIRequestContext, locale: "ar" | "en" = "ar") {
  const { headers, owner, session } = await shop(request);
  const slug = owner.companyCode;
  const post = async (path: string, data: object) => {
    const res = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).data;
  };
  const original = (await (await request.get(settings, { headers })).json()).data;
  const drinks = await post("/categories", { name: "Drinks", nameAr: "مشروبات" });
  const plates = await post("/categories", { name: "Breakfast", nameAr: "فطور" });
  const options = await post("/modifier-groups", { name: "Choose milk", nameAr: "نوع الحليب", selectionType: "single",
    minSelect: 1, maxSelect: 1, required: true, options: [{ name: "Oat", nameAr: "شوفان", priceDelta: 0.75 },
      { name: "No milk", nameAr: "بدون حليب", priceDelta: -0.25 }] });
  const add = (name: string, nameAr: string, price: number, categoryId = drinks.id, change = {}) => post("/products", {
    name, nameAr, price, cost: 1, unit: "piece", categoryId, productType: "retail_item", modifierGroupIds: [],
    active: true, trackStock: true, stockQty: 5, lowStockThreshold: 1, ...change,
  });
  const water = await add("Spring water", "مياه معدنية", 3, drinks.id, { stockQty: 1 });
  await add("Cardamom coffee", "قهوة بالهيل", 6, drinks.id, { modifierGroupIds: [options.id], description: "Fresh ground coffee, served hot",
    descriptionAr: "بن طازج مطحون مع الهيل، يُقدّم ساخنًا" });
  await add("Sage tea", "شاي بالميرمية", 4.25);
  await add("Orange juice", "عصير برتقال", 7.50);
  await add("Labneh and olive oil", "لبنة وزيت زيتون", 11, plates.id, { descriptionAr: "مع خبز الطابون والزعتر البلدي", description: "With taboon bread and local thyme" });
  await add("Falafel and pickles", "فلافل ومخلل", 8, plates.id);
  await add("Hummus", "حمّص", 9.50, plates.id);
  await add("Out of stock", "غير متوفر", 5, plates.id, { stockQty: 0 });
  let configuration = { ...original, slug, enabled: true, whatsappNumber: "970599123456", availabilityOverride: "open",
    serviceModes: ["pickup", "delivery", "dine_in"], defaultLocale: locale, menuNote: "Fresh from our kitchen", menuNoteAr: "من مطبخنا كل صباح" };
  async function save(input: object = {}) {
    const result = await request.patch(settings, { headers, data: { ...configuration, ...input } });
    expect(result.ok(), await result.text()).toBeTruthy();
    configuration = (await result.json()).data;
  }
  await save();
  const ledger = async () => {
    const receipts = (await (await request.get(base + "/orders", { headers })).json()).data;
    const drawer = (await (await request.get(base + "/cash-sessions/current", { headers })).json()).data;
    const items = (await (await request.get(base + "/products", { headers })).json()).data;
    return { receipts, drawer, units: items.map((item: { id: string; stockQty: number }) => [item.id, item.stockQty]) };
  };
  return { headers, session, post, water, ledger, save, slug, address: publicSite + slug };
}

async function intercept(page: Page) {
  const urls: URL[] = [];
  await page.context().route("https://wa.me/**", async route => {
    urls.push(new URL(route.request().url()));
    await route.fulfill({ status: 204 });
  });
  const publicCalls: string[] = [];
  page.on("request", req => {
    if (req.url().includes("/api/")) publicCalls.push(req.method() + " " + new URL(req.url()).pathname);
  });
  return { urls, publicCalls };
}

async function inspect(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/menu-" + name + ".png", animations: "disabled" });
  expect(await accessibilityFailures(page)).toEqual([]);
}

test.describe("Menu search", () => {
  test.use({ hasTouch: true });
  test("tapping the icon focuses search and Clear stays independently operable", async ({ page, request }) => {
    const { address } = await menuFixture(request, "ar");
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(address);
    for (const ar of [true, false]) {
      if (!ar) await page.getByRole("button", { name: "English" }).tap();
      const search = page.getByRole("searchbox", { name: ar ? "البحث في القائمة" : "Search the menu" });
      await page.locator(".search label svg").tap();
      await expect(search).toBeFocused();
      await search.fill(ar ? "قهوة" : "coffee");
      await page.keyboard.press("Tab");
      const clear = page.getByRole("button", { name: ar ? "مسح البحث" : "Clear search" });
      await expect(clear).toBeFocused();
      await clear.tap();
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
    }
  });
});

for (const locale of ["ar", "en"] as const) {
  test("same-tab baskets stay separate for each table and the plain menu · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { address, slug } = await menuFixture(request, locale);
    const { urls } = await intercept(page);
    await page.setViewportSize({ width: 360, height: 740 });
    const water = ar ? "مياه معدنية" : "Spring water";
    const tea = ar ? "شاي بالميرمية" : "Sage tea";
    const juice = ar ? "عصير برتقال" : "Orange juice";
    const delivery = ar ? "توصيل" : "Delivery";
    const table = ar ? "طاولة " : "Table ";
    const cart = page.getByRole("button", { name: ar ? /مراجعة الطلب/ : /Review request/ });
    const dialog = page.getByRole("dialog");
    const visitEmpty = async (code: string) => {
      await page.goto(address + "?table=" + code);
      await expect(page.getByText(table + code, { exact: true })).toBeVisible();
      await expect(cart).toHaveCount(0);
    };
    const add = async (name: string) => {
      await page.getByRole("button", { name }).click();
      await dialog.getByRole("button", { name: ar ? /أضف للطلب/ : /Add to request/ }).click();
      await expect(cart).toContainText("(1)");
    };
    const review = async (method: string, item: string) => {
      await cart.click();
      await expect(dialog).toContainText(method);
      await expect(dialog.getByRole("article")).toHaveCount(1);
      await expect(dialog.getByRole("article")).toContainText(item);
    };

    await page.goto(address);
    await page.getByRole("button", { name: delivery, exact: true }).click();
    await add(water);
    await expect.poll(() => page.evaluate(key => sessionStorage.getItem(key), "request." + slug)).toContain(water);
    await visitEmpty("12");
    await add(tea);
    await visitEmpty("13");
    await add(juice);
    await page.reload();
    await review(table + "13", juice);
    await dialog.getByRole("button", { name: /WhatsApp|واتساب/ }).click();
    await expect.poll(() => urls.length).toBe(1);
    const message = urls[0].searchParams.get("text");
    expect(message).toContain(table + "13");
    expect(message).toContain(juice);
    expect(message).not.toContain(tea);
    expect(message).not.toContain(water);
    await dialog.getByRole("button", { name: (ar ? "حذف " : "Remove ") + juice }).click();
    await expect(cart).toHaveCount(0);

    await page.goto(address + "?table=١٢");
    await review(table + "12", tea);
    await page.goto(address);
    await review(delivery, water);
    await visitEmpty("13");
  });

  test("public menu checks modifiers, table, locale, total and request only · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    test.setTimeout(90_000); // Three independent accessibility scans, plus the intercepted handoff.
    const { address, slug, ledger } = await menuFixture(request, locale);
    const initial = await ledger();
    const { urls, publicCalls } = await intercept(page);
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    await page.goto(address + "?table=١٢");
    const coffee = page.getByRole("button", { name: ar ? /قهوة بالهيل/ : /Cardamom coffee/ });
    await expect(coffee).toBeVisible({ timeout: 4000 });
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("button", { name: ar ? "داخل المطعم" : "Dine in" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/غير متوفر|Out of stock/)).toHaveCount(0);
    await inspect(page, "catalog-" + locale);
    const table = ar ? "طاولة 12" : "Table 12";
    const dineIn = page.getByRole("button", { name: ar ? "داخل المطعم" : "Dine in", exact: true });
    await expect(dineIn).toHaveAccessibleDescription(table);
    const search = page.getByRole("searchbox");
    await search.fill("no-such-item");
    await page.getByRole("button", { name: ar ? "مسح البحث" : "Clear search" }).press("Enter");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(dineIn).toHaveAccessibleDescription(table);
    await page.getByRole("button", { name: ar ? "بداية القائمة" : "Back to top" }).press("Enter");
    await expect(dineIn).toBeFocused();
    await coffee.click();
    const dialog = page.getByRole("dialog", { name: ar ? "قهوة بالهيل" : "Cardamom coffee" });
    const add = dialog.getByRole("button", { name: ar ? /أضف للطلب/ : /Add to request/ });
    await expect(add).toBeDisabled();
    await dialog.getByRole("radio", { name: ar ? /بدون حليب/ : /No milk/ }).check();
    await expect(add).toContainText("5.75");
    await inspect(page, "options-" + locale);
    await page.keyboard.press("Escape");
    await expect(coffee).toBeFocused();
    await coffee.click();
    await dialog.getByRole("radio", { name: ar ? /شوفان/ : /Oat/ }).check();
    await dialog.getByRole("button", { name: ar ? "زيادة الكمية" : "Increase quantity", exact: true }).click();
    await expect(add).toContainText("13.50");
    await add.click();
    const cart = page.getByRole("button", { name: ar ? /مراجعة الطلب/ : /Review request/ });
    await expect(cart).toContainText("13.50");
    await cart.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText(ar ? "طاولة 12" : "Table 12");
    await inspect(page, "basket-" + locale);
    await sheet.getByRole("button", { name: /WhatsApp|واتساب/ }).click();
    await expect.poll(() => urls.length).toBe(1);
    expect(urls[0].pathname).toBe("/970599123456");
    const message = urls[0].searchParams.get("text")!;
    for (const value of ar ? ["طاولة 12", "قهوة بالهيل", "شوفان", "13.50", "تأكيد المتجر"] :
      ["Table 12", "Cardamom coffee", "Oat", "13.50", "store confirms"]) expect(message).toContain(value);
    expect(message).not.toMatch(/[٠-٩۰-۹]/);
    expect(publicCalls).toEqual(["GET /api/v1/public/menu/" + slug, "POST /api/v1/public/menu/" + slug + "/check"]);
    expect(await ledger()).toEqual(initial);
  });
}

test("a changed price, last unit, pause and network failure never send an outdated basket", async ({ page, request }) => {
  const { headers, post, water, save, address } = await menuFixture(request, "en");
  await save({ serviceModes: ["pickup"] });
  const { urls } = await intercept(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(address + "?table=١٢");
  await page.getByRole("button", { name: /Spring water/ }).click({ timeout: 4000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Add to request/ }).click();
  await page.getByRole("button", { name: /Review request/ }).click();
  await expect(dialog).not.toContainText("Table");
  const handoff = dialog.getByRole("button", { name: /WhatsApp/ });
  await save({ serviceModes: ["delivery"] });
  await handoff.click();
  await expect(dialog.getByRole("alert")).toContainText("service changed");
  await expect(dialog).toContainText("Delivery");
  expect(urls).toEqual([]);
  const price = await request.patch(base + "/products/" + water.id, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { price: 3.5 } });
  expect(price.ok(), await price.text()).toBeTruthy();
  await handoff.click();
  await expect(dialog.getByRole("alert")).toContainText("changed");
  await expect(dialog).toContainText("3.50");
  await page.route("**/public/menu/*/check", route => route.abort(), { times: 1 });
  await handoff.click();
  await expect(dialog.getByRole("alert")).toContainText("connection");
  await expect(page.locator("header .open")).toContainText("Availability unconfirmed");
  const recheck = dialog.getByRole("button", { name: "Check availability again" });
  const copy = dialog.getByRole("button", { name: "Copy" });
  await expect(handoff.or(copy)).toHaveCount(0);
  await save({ availabilityOverride: "closed" });
  await recheck.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("closed");
  await expect(page.locator("header .open")).toContainText("Closed now");
  await expect(handoff.or(copy)).toHaveCount(0);
  await save({ availabilityOverride: "open" });
  await post("/products/" + water.id + "/stock-movements", { delta: -1, reason: "damage" });
  await recheck.click();
  await expect(dialog.getByRole("alert")).toContainText("available");
  await expect(dialog.getByRole("article")).toContainText("Remove this item");
  await expect(dialog.getByRole("button", { name: /Increase quantity/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Remove Spring water" })).toBeEnabled();
  await expect(handoff.or(copy)).toHaveCount(0);
  await save({ enabled: false });
  await recheck.click();
  await expect(dialog.getByRole("alert")).toContainText("unavailable");
  await expect(handoff.or(copy)).toHaveCount(0);
  await expect(recheck).toBeEnabled();
  await expect(dialog).toContainText("Spring water");
  await inspect(page, "changed-320");
  expect(urls).toEqual([]);
});


test("retry, search, service choice, night theme, remembered language and total stock across lines", async ({ page, request }) => {
  const { address } = await menuFixture(request);
  const { urls } = await intercept(page);
  await page.setViewportSize({ width: 375, height: 720 });
  await page.route("**/api/v1/public/menu/*", route => route.abort(), { times: 1 });
  await page.goto(address + "?table=A-١٢");
  await page.getByRole("button", { name: "إعادة المحاولة" }).click();
  const search = page.getByRole("searchbox");
  await search.fill("حمص");
  await expect(page.getByRole("button", { name: /حمّص/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /قهوة بالهيل/ })).toHaveCount(0);
  await page.getByRole("button", { name: "الوضع الداكن" }).click();
  await inspect(page, "dark-search");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("button", { name: /Hummus/ })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("button", { name: /Cardamom coffee/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Dark mode" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Delivery" }).click();
  const dialog = page.getByRole("dialog");
  for (let i = 0; i < 2; ++i) {
    await page.getByRole("button", { name: /Spring water/ }).click();
    await dialog.getByRole("button", { name: /Add to request/ }).click();
  }
  await page.getByRole("button", { name: /Review request/ }).click();
  await expect(dialog).toContainText("Delivery");
  await page.reload();
  await page.getByRole("button", { name: /Review request/ }).click();
  await expect(dialog).toContainText("Delivery");
  await expect(dialog).not.toContainText("A-12");
  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect(dialog.getByRole("alert")).toContainText("no longer available");
  await expect(dialog.getByRole("button", { name: /WhatsApp|Copy/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Check availability again" })).toBeEnabled();
  expect(urls).toHaveLength(0);
  await expect(dialog.getByRole("button", { name: /Increase quantity/ }).first()).toBeDisabled();
  await dialog.getByRole("button", { name: /Remove Spring water/ }).first().click();
  await expect(dialog.getByRole("button", { name: /Increase quantity/ })).toBeEnabled();
  await expect(dialog).not.toContainText("Reduce the total");
  await inspect(page, "dark-review");
  await dialog.getByRole("button", { name: /WhatsApp/ }).click();
  await expect.poll(() => urls.length).toBe(1);
  const message = urls[0].searchParams.get("text");
  expect(message).toContain("Delivery");
  expect(message).not.toContain("Table");
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
});

test("a 31st line is blocked and all 30 long Arabic lines survive reload and clipboard failure", async ({ request, page }) => {
  test.setTimeout(120_000); // Thirty separate picker cycles plus reload and revalidation.
  const { address, post, water, ledger } = await menuFixture(request);
  const { urls, publicCalls } = await intercept(page);
  const nameAr = "وجبة خاصة " + "فطائر جبنة وزيتون ".repeat(7);
  await post("/products", { name: "Special plate", nameAr, price: 3, cost: 1, unit: "piece",
    categoryId: water.categoryId, productType: "retail_item", modifierGroupIds: [], active: true, trackStock: true,
    stockQty: 30, lowStockThreshold: 1 });
  const original = await ledger();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto(address);
  await page.route("**/public/menu/*/check", async route => {
    const response = await route.fetch();
    const { data } = await response.json();
    data.store.nameAr = "فرع آخر";
    await route.fulfill({ response, json: { data } });
  });
  const plate = page.getByRole("button", { name: /وجبة خاصة/ });
  const sheet = page.getByRole("dialog");
  for (let i = 0; i < 30; ++i) {
    await plate.click();
    await sheet.getByRole("button", { name: /أضف للطلب/ }).click();
  }
  await page.reload();
  await plate.click();
  await expect(sheet).toContainText("الحد الأقصى 30");
  await expect(sheet).toContainText("90.00");
  await sheet.getByRole("button", { name: /واتساب/ }).click();
  await expect(sheet.getByRole("alert")).toContainText("تغيّرت");
  await expect(sheet.getByRole("textbox")).toHaveCount(0);
  await sheet.getByRole("button", { name: /واتساب/ }).click();
  await expect(sheet.getByRole("alert")).toContainText("أطول");
  const text = sheet.getByRole("textbox", { name: "نص الطلب" });
  const full = await text.inputValue();
  expect(full.match(/وجبة خاصة/g)).toHaveLength(30);
  expect(full).toContain("30. 1 × وجبة خاصة");
  expect(full).toContain("90.00");
  expect(full).toContain("تأكيد المتجر");
  await expect(sheet.getByRole("button", { name: /واتساب/ })).toHaveCount(0);
  await sheet.getByRole("button", { name: "نسخ الطلب" }).click();
  await expect(sheet.getByRole("alert")).toContainText("تعذّر النسخ التلقائي");
  await expect(sheet.getByRole("button", { name: /واتساب/ })).toHaveCount(0);
  await expect(text).toHaveValue(full);
  await expect(text).toBeFocused();
  await expect(text).toHaveJSProperty("selectionStart", 0);
  await expect(text).toHaveJSProperty("selectionEnd", full.length);
  await text.press("ArrowLeft");
  await sheet.getByRole("button", { name: "تحديد النص كاملًا" }).press("Enter");
  await expect(text).toBeFocused();
  await expect(text).toHaveJSProperty("selectionStart", 0);
  await expect(text).toHaveJSProperty("selectionEnd", full.length);
  expect(publicCalls.filter(call => call.endsWith("/check"))).toHaveLength(3);
  await inspect(page, "long-ar");
  expect(urls).toHaveLength(0);
  expect(await ledger()).toEqual(original);
});

test("enlarged category navigation keeps the selected middle section current", async ({ page, request }) => {
  const { address } = await menuFixture(request);
  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto(address);
  const links = page.locator(".category-bar a");
  await expect(links.nth(2)).toBeAttached();
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "150%";
    await document.fonts.ready;
  });
  await links.nth(1).click();
  await expect.poll(() => page.locator(".category").nth(1).evaluate(section =>
    Math.abs(section.getBoundingClientRect().top - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)),
  )).toBeLessThan(2);
  await expect(links.nth(1)).toHaveAttribute("aria-current", "location");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(links.first()).toHaveAttribute("aria-current", "location");
});

test("showcase QR keeps a local preview across languages and reload without a handoff", async ({ page, request }) => {
  const { address, slug, ledger } = await menuFixture(request);
  const initial = await ledger();
  const { urls, publicCalls } = await intercept(page);
  await page.route("**/public/menu/" + slug, async route => {
    const response = await route.fetch();
    const { data } = await response.json();
    await route.fulfill({ response, json: { data: { ...data, simulation: true, whatsappNumber: null,
      store: { currency: data.store.currency, theme: data.store.theme, name: "Al-Manara Branch", nameAr: "فرع المنارة" },
      menuNote: "Practice menu · No request will be sent", menuNoteAr: "قائمة تجريبية · لن يُرسل طلب" } } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(address + "?table=١٢");
  await expect(page.getByText("قائمة تجريبية · لن يُرسل طلب")).toBeVisible();
  await inspect(page, "practice-ar");
  await page.getByRole("button", { name: /قهوة بالهيل/ }).press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("لن يُرسل طلب");
  await sheet.getByRole("radio", { name: /شوفان/ }).check();
  await inspect(page, "practice-picker-ar");
  await sheet.getByRole("button", { name: /أضف للمعاينة/ }).click();
  await expect(page.getByRole("button", { name: /معاينة السلة/ })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Al-Manara Branch" })).toBeVisible();
  await expect(page.getByText("Open for requests")).toHaveCount(0);
  await page.getByRole("button", { name: /Preview basket/ }).click();
  await expect(sheet).toContainText("Practice menu · No request will be sent");
  await expect(sheet).toContainText("6.75");
  await expect(sheet).toContainText("Table 12");
  await expect(sheet.getByRole("button", { name: /WhatsApp|Copy/ })).toHaveCount(0);
  await inspect(page, "practice-preview-en");
  await page.emulateMedia({ forcedColors: "active" });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  for (const [width, height] of [[320, 568], [568, 320], [600, 360], [640, 360], [768, 1024], [1024, 576], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    const bounds = await sheet.evaluate(dialog => ({
      overflow: Array.from(dialog.querySelectorAll(".sheet-layout, .sheet-content, footer"))
        .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => [node.tagName, node.className, node.scrollWidth, node.clientWidth]),
      targets: Array.from(dialog.querySelectorAll("button")).every(button => button.offsetWidth >= 44 && button.offsetHeight >= 44),
    }));
    expect(bounds, String(width)).toEqual({ overflow: [], targets: true });
  }
  await sheet.getByRole("button", { name: "Start over" }).press("Enter");
  await expect(sheet).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Al-Manara Branch" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Preview basket/ })).toHaveCount(0);
  expect(publicCalls.every(call => call.startsWith("GET "))).toBe(true);
  expect(urls).toEqual([]);
  expect(await ledger()).toEqual(initial);
});

test("Arabic identity and destination changes stop both handoffs and a stale tab can only preview", async ({ page, request }) => {
  const { address, slug } = await menuFixture(request);
  const { urls } = await intercept(page);
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: {
    writeText: async () => { sessionStorage.setItem("copied", "yes"); },
  } }));
  let step = 0;
  await page.route("**/public/menu/*/check", async route => {
    const response = await route.fetch();
    const { data } = await response.json();
    step++;
    data.store.nameAr = step === 1 ? "الفرع الجديد" : null;
    if (step === 3) data.whatsappNumber = "970599123457";
    if (step === 4) Object.assign(data, { simulation: true, whatsappNumber: null,
      menuNoteAr: "قائمة تجريبية · لن يُرسل طلب", menuNote: "Practice menu · No request will be sent" });
    await route.fulfill({ response, json: { data } });
  });
  await page.goto(address);
  await page.getByRole("button", { name: /مياه معدنية/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: /أضف للطلب/ }).click();
  await page.getByRole("button", { name: /مراجعة الطلب/ }).click();
  for (const action of [/واتساب/, /نسخ/, /واتساب/, /نسخ/]) {
    const checked = page.waitForResponse(res => res.url().endsWith("/check"));
    await sheet.getByRole("button", { name: action }).click();
    await checked;
    if (step < 4) await expect(sheet.getByRole("alert")).toContainText("تغيّرت");
    if (step === 1) await expect(sheet).toContainText("الفرع الجديد");
  }
  await expect(sheet.getByRole("button", { name: "ابدأ من جديد" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /واتساب|نسخ/ })).toHaveCount(0);
  await expect(sheet.getByRole("alert")).toContainText("لن يُرسل طلب");
  expect(await page.evaluate(() => sessionStorage.getItem("copied"))).toBeNull();
  await sheet.getByRole("button", { name: "ابدأ من جديد" }).click();
  await expect.poll(() => page.evaluate(key => Object.keys(sessionStorage).filter(k => k.includes(key)), slug)).toEqual([]);
  expect(urls).toEqual([]);
});
