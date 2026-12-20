import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";
import { checkTill } from "./till-layout";
import { accessibilityFailures } from "./accessibility";

const sizes = [[320, 568], [360, 740], [390, 844], [412, 915], [600, 800], [768, 1024],
  [800, 600], [1024, 600], [1024, 768], [1280, 720], [1366, 768], [1920, 1080]] as const;

async function counter(request: APIRequestContext, size = 1) {
  const { owner, headers } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const password = "counter-tests1";
  await post("/users", { name: "موظف الصندوق", username: "till", role: "cashier", password });
  await post("/users", { name: "Shift supervisor", username: "lead", role: "manager", password, pin: "5001" });
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Groceries", nameAr: "تموينات" });
  const group = await post("/modifier-groups", { name: "Serve with", nameAr: "مع", selectionType: "multiple", required: true,
    minSelect: 1, maxSelect: 2, options: [{ name: "Citrus", nameAr: "ليمون", priceDelta: 0.75 },
      { name: "Mint", nameAr: "نعناع", priceDelta: 0 }, { name: "Without ice", nameAr: "بدون ثلج", priceDelta: -0.25 }] });
  for (let i = 0; i <= size; i++) {
    const name = i === size ? "Empty bottle" : i === size - 1 && size > 1 ? "Cold spring water from the mountains west of Ramallah in a reusable glass bottle" : "Water " + i;
    const nameAr = i === size ? "قنينة فارغة" : i === size - 1 && size > 1 ? "مياه ينابيع باردة من جبال غرب رام الله في قنينة زجاجية قابلة لإعادة الاستخدام" : "مياه " + i;
    await post("/products", { name, nameAr, barcode: "0003" + i.toString().padStart(2, "0"),
      price: 3, cost: 1, unit: "piece", productType: "retail_item", modifierGroupIds: size > 1 && i === size - 1 ? [group.id] : [],
      trackStock: true, active: true, stockQty: i === size ? 0 : 2, lowStockThreshold: 2, categoryId: category.id });
  }
  const session = await post("/auth/login", { companyCode: owner.companyCode, username: "till", password });
  return { session, drawer, headers };
}

async function save(page: Page, name: string) {
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({
    animations: "disabled", path: process.env.POS_EVIDENCE_DIR + "/" + name + ".png",
  });
}

for (const locale of ["ar", "en"] as const) {
  test(`${locale} cashier sells in three desktop taps and four phone taps with accessible controls`, async ({ request, page }) => {
    const { session } = await counter(request);
    const errors: unknown[] = [];
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visit(page, session.token, "/pos", locale);
    for (const mobile of [false, true]) {
      await page.setViewportSize(mobile ? { width: 360, height: 740 } : { width: 1366, height: 768 });
      await page.emulateMedia({ colorScheme: mobile ? "dark" : "light" });
      const water = page.getByRole("button", { name: /^(Water 0|مياه 0) / });
      await expect(water).toBeEnabled();
      await expect(page.getByRole("button", { name: /^(Empty bottle|قنينة فارغة) / })).toBeDisabled();
      await expect(page.locator(".pos-canvas > [role=status]")).toHaveCount(0);
      await expect(page.locator(".till-products img")).toHaveCount(0);
      await save(page, `cashier-start-${locale}-${mobile}`);
      errors.push(...await accessibilityFailures(page));
      await water.click();
      if (mobile) await page.getByTestId("show-ticket").click();
      const exact = page.getByRole("button", { name: /بالضبط|Exact amount/ });
      await expect(exact).toBeInViewport({ ratio: 1 });
      await exact.click();
      await expect(page.getByTestId("change-due")).toContainText("0.00");
      await save(page, `cashier-due-${locale}-${mobile}`);
      if (mobile) errors.push(...await accessibilityFailures(page));
      const complete = page.locator(".pos-action-primary");
      await expect(complete).toBeInViewport({ ratio: 1 });
      await complete.click();
      await expect(page.locator("[data-receipt]")).toContainText("3.00");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    }
    expect(errors).toEqual([]);
  });

  test(`${locale} dark till keeps thirty lines and selected modifiers through rotation, zoom and keyboard reflow`, async ({ request, page }) => {
    test.setTimeout(120000);
    const { session } = await counter(request, 30);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await visit(page, session.token, "/pos", locale);
    await expect(page.locator(".pos-canvas > [role=status]")).toHaveCount(0);
    const search = page.locator(".till-products input").first();
    const lines = page.locator(".till-lines article");
    await expect(page.getByRole("button", { name: /^(Water 0|مياه 0) / })).toBeEnabled();
    await page.keyboard.press("F2");
    await expect(search).toBeFocused();
    for (let i = 0; i < 30; i++) {
      await search.fill("0003" + i.toString().padStart(2, "0"));
      await search.press("Enter");
      if (i < 29) await expect(lines).toHaveCount(i + 1);
    }
    const dialog = page.getByRole("dialog");
    const add = dialog.getByRole("button", { name: /Add to ticket|إضافة للفاتورة/ });
    await expect(add).toBeDisabled();
    const citrus = dialog.getByRole("button", { name: /Citrus|ليمون/ });
    const mint = dialog.getByRole("button", { name: /Mint|نعناع/ });
    await citrus.click();
    await mint.click();
    await expect(citrus).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: /Without ice|بدون ثلج/ })).toBeDisabled();
    await expect(dialog).toContainText("3.75");
    await page.keyboard.press("F8");
    await expect(dialog).toBeVisible();
    await add.click();
    await expect(lines).toHaveCount(30);
    await expect(lines.last()).toContainText(locale === "ar" ? "ليمون" : "Citrus");
    const cash = page.locator("#cash-received");
    for (const [width, height] of sizes) {
      await test.step(`${width}×${height}`, async () => {
        await page.setViewportSize({ width, height });
        await checkTill(page);
        await cash.fill("١٠٠");
        await expect(page.getByTestId("change-due")).toContainText("9.25");
        await expect(page.getByTestId("change-due")).toBeInViewport({ ratio: 1 });
        await expect(page.locator(".pos-action-primary")).toBeEnabled();
        expect(await page.locator(".till-payment").evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
        await save(page, `basket-${locale}-${width}x${height}`);
      });
    }
    // Equivalent CSS viewports for 125%, 150%, and 200% zoom at 1280×720.
    for (const [width, height] of [[1024, 576], [853, 480], [640, 360], [568, 320], [360, 390]]) {
      await page.setViewportSize({ width, height });
      await expect(lines).toHaveCount(30);
      await expect(cash).toHaveValue("100");
      const complete = page.locator(".pos-action-primary");
      await complete.scrollIntoViewIfNeeded();
      await expect(complete).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await save(page, `reflow-${locale}-${width}x${height}`);
    }
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
    await expect(page.locator(".pos-action-primary")).toBeInViewport({ ratio: 1 });
    await page.locator(".pos-action-primary").click();
    await expect(page.locator("[data-receipt]")).toContainText("90.75");
    await expect(page.locator("[data-receipt]")).toContainText("9.25");
  });
}
