import { expect, test, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

const market = [
  ["Orange juice", "عصير برتقال", "juice.jpg"],
  ["Arabic coffee with cardamom · medium roast in a resealable family bag 500 g", "قهوة عربية بالهيل متوسطة التحميص في كيس عائلي قابل للإغلاق ٥٠٠ غرام", "arabic-coffee.jpg"],
  ["Butter croissant", "كرواسان بالزبدة", "croissant.jpg"],
  ["Chocolate cake", "كيكة الشوكولاتة", "cake.jpg"],
  ["Fresh milk", "حليب طازج", "soda.jpg"],
  ["Cold brew", "قهوة باردة", "coffee.jpg"],
  ["Dates 250 g", "تمر ٢٥٠ غرام", "missing.jpg"],
  ["Eggs · dozen", "بيض · دزينة", ""],
  ["Garden salad", "سلطة خضراء", "salad.jpg"],
  ["Halloumi kaak", "كعك بالحلوم", "halloumi-kaak.jpg"],
];
const restaurant = [
  ["Arabic coffee", "قهوة عربية", "arabic-coffee.jpg"],
  ["Chicken musakhan rolls with sumac, toasted almonds and caramelized onions", "لفائف مسخن الدجاج بالسماق واللوز المحمص والبصل المكرمل", "musakhan-roll.webp"],
  ["Chocolate gateau", "كيكة الشوكولاتة", "cake.jpg"],
  ["Falafel wrap", "سندويشة فلافل", "falafel-sandwich.webp"],
  ["Fresh lemonade", "ليمون بالنعناع", "mint-lemonade.jpg"],
  ["Garden salad", "سلطة خضراء", "salad.jpg"],
  ["Garlic sauce", "صلصة الثوم", "missing.jpg"],
  ["Green olives", "زيتون أخضر", ""],
  ["Halloumi kaak", "كعك بالحلوم", "halloumi-kaak.jpg"],
  ["Jerusalem pizza", "بيتزا القدس", "jerusalem-pizza.jpg"],
];

async function capture(page: Page, name: string) {
  if (!process.env.POS_EVIDENCE_DIR) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(img => img.getBoundingClientRect().top < innerHeight)
      .map(img => img.decode().catch(() => undefined)));
  });
  await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + name + ".png", animations: "disabled" });
}

for (const food of [false, true]) {
  const kind = food ? "restaurant" : "supermarket";
  test(`busy ${kind} · photos, fallbacks and rapid scans post once from a thousand-item catalog`, async ({ page, request }) => {
    test.setTimeout(90000);
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      if (!response.ok()) throw new Error(path + " " + (await response.text()).slice(0, 500));
      return (await response.json()).data;
    };
    const drawer = await post("/cash-sessions", { openingFloat: 0 });
    const display = await post("/categories", food ? { name: "House specials", nameAr: "أطباقنا" } : { name: "Grab and go", nameAr: "وجبات سريعة" });
    const stock = food ? restaurant : market;
    const group = food && await post("/modifier-groups", { name: "Roast", nameAr: "التحميص", selectionType: "single", required: true,
      minSelect: 1, maxSelect: 1, options: [{ name: "Dark", nameAr: "غامق", priceDelta: 0.75 }, { name: "Medium", nameAr: "وسط", priceDelta: 0 }] });
    const photos = new Set(["juice.jpg", "croissant.jpg", "cake.jpg", "soda.jpg", "coffee.jpg", "salad.jpg"]);
    for (const [index, [name, nameAr, image]] of stock.entries()) {
      await post("/products", { name, nameAr, sku: "PS-" + (310 + index), barcode: "0598000" + index, unit: "piece",
        imageUrl: image ? (photos.has(image) ? "/fixture/" : "/showcase/") + image : null,
        price: 4 + index, active: true, trackStock: true, stockQty: 100, categoryId: display.id,
        modifierGroupIds: group && index === 0 ? [group.id] : [] });
    }
    const categories = food ? [["Catering", "ضيافة"], ["Sharing plates", "أطباق للمشاركة"]] : [["Pantry", "مؤونة"], ["Chilled", "مبردات"]];
    for (const [name, nameAr] of categories) await post("/categories", { name, nameAr });
    const rows = Array.from({ length: 1000 }, (_, i) => {
      const [name, nameAr] = stock[i % stock.length];
      const size = 2 + Math.floor(i / 10) % 10;
      const pack = Math.floor(i / 100) + 1;
      return { name: `${name} · ${size} × ${pack} ${food ? "servings" : "packs"}`, nameAr: `${nameAr} · ${size} × ${pack} ${food ? "حصص" : "عبوات"}`,
        category: categories[i % 2][0], price: String(size * pack), sku: "B-" + i, barcode: String(93000000 + i) };
    });
    const preview = await post("/products/import/preview", { rows });
    expect(preview.summary.create).toBe(rows.length);
    expect((await post("/products/import/apply", { rows, previewId: preview.previewId })).products).toHaveLength(rows.length);
    await page.route("**/fixture/*", route => {
      const file = new URL(route.request().url()).pathname.split("/").pop()!;
      return photos.has(file) ? route.fulfill({ path: "src/assets/products/" + file }) : route.abort();
    });
    await page.route("**/showcase/missing.jpg", route => route.fulfill({ status: 404 }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(page, session.token, "/pos", food ? "ar" : "en");
    const categoriesBar = page.locator(".till-category-strip");
    await expect(categoriesBar.locator("button").first()).toContainText("1010");
    await categoriesBar.getByRole("button", { name: new RegExp(food ? display.nameAr : display.name) }).click();
    const cards = page.locator(".till-grid > div > button:first-child");
    await expect(cards).toHaveCount(10);
    await expect(page.locator(".till-grid img")).toHaveCount(8);
    await expect.poll(() => page.locator(".till-grid img").first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    if (food) {
      await cards.filter({ hasText: stock[0][1] }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: /غامق/ }).click();
      await dialog.getByRole("button", { name: /إضافة للفاتورة/ }).click();
      await expect(page.locator(".till-line")).toContainText("غامق");
    }
    const bulk = [...rows.slice(0, 29), rows.at(-1)!];
    const codes = [...bulk.map(row => row.barcode), ...stock.map((_, i) => "0598000" + i).slice(food ? 1 : 0), ...Array(10).fill("05980001")];
    // F9 is the supported scanner prefix. No pauses or UI waits between scans.
    for (const code of codes) {
      await page.keyboard.press("F9");
      await page.keyboard.type(code);
      await page.keyboard.press("Enter");
    }
    const lines = page.locator(".till-line");
    await expect(lines).toHaveCount(40);
    const expected = bulk.reduce((sum, item) => sum + Number(item.price), 0) + 85 + 50 + (food ? 0.75 : 0);
    await expect(page.locator(".till-amounts")).toContainText(expected.toFixed(2));
    await expect(lines.filter({ hasText: "PS-311" }).locator(".till-line-actions button .num")).toHaveText("11");
    const missing = cards.filter({ hasText: "PS-316" });
    await expect(missing.locator("img")).toHaveCount(0);
    const badge = missing.locator(".till-quantity");
    await expect(badge).toContainText("1");
    expect(await badge.evaluate(el => el.clientWidth < el.parentElement!.clientWidth / 2)).toBe(true);
    // Scroll only the ticket. Moving all ancestor scrollers would hide the workstation header.
    await lines.filter({ hasText: "PS-310" }).evaluate(el => {
      const list = el.closest(".till-lines")!;
      list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top;
    });
    await expect(page.getByTestId("counter-identity")).toBeInViewport({ ratio: 1 });
    await capture(page, kind + "-desktop");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveClass(/dark/);
    for (const [width, height] of [[1024, 768], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await expect(cards.first()).toBeInViewport();
      await capture(page, kind + "-" + width);
      if (width === 390) {
        await page.getByTestId("show-ticket").click();
        await expect(lines.last()).toBeVisible();
        await capture(page, kind + "-ticket");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await page.getByRole("button", { name: /بالضبط|Exact amount/ }).click();
    const sale = page.waitForResponse(r => r.url().endsWith("/orders") && r.request().method() === "POST");
    await page.locator(".pos-action-primary").click();
    const result = await sale;
    expect(result.ok(), await result.text()).toBeTruthy();
    const receipt = (await result.json()).data;
    expect(receipt.items).toHaveLength(40);
    await expect(page.locator("[data-receipt]")).toContainText(receipt.receiptNumber);
    const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
    expect((await stats.json()).data).toMatchObject({ orders: 1, totalSales: expected, expectedCash: expected });
    const lookup = await request.get(base + "/products/find-by-code?code=05980001", { headers });
    expect((await lookup.json()).data.stockQty).toBe(89);
  });
}
