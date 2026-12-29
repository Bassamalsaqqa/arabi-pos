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

// Inspect the live positions before fill/click can scroll a clipped control into view.
async function expectTenderInView(page: Page) {
  const parts = page.locator(".till-amounts > div:not([aria-hidden]) > :is(span,bdi), .till-cash :is(label,input,button), .cash-chip, .pos-action-primary, .pos-action-secondary");
  const awaitingCash = await page.locator("#cash-received").inputValue() === "";
  await expect(parts).toHaveCount(awaitingCash ? 12 : 14);
  for (const part of await parts.all()) await expect(part).toBeInViewport({ ratio: 1 });
  const problems = await parts.evaluateAll(nodes => nodes.flatMap(node => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const view = window.visualViewport;
    const clipped = view && (box.top < view.offsetTop - 1 || box.bottom > view.offsetTop + view.height + 1);
    const tooSmall = node.matches("button,input") &&
      (box.width < 44 || box.height < (node.matches(".pos-action-primary") ? 48 : 44));
    return clipped || tooSmall || !node.contains(hit) ? [{
      node: node.outerHTML.slice(0, 120), hit: hit?.outerHTML.slice(0, 120), box: box.toJSON(), clipped, tooSmall,
      viewport: view && { offsetTop: view.offsetTop, height: view.height },
    }] : [];
  }));
  expect(problems).toEqual([]);
  expect(await page.locator(".till-ticket").evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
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

  test(`${locale} short Pay confirms F9 scans without moving focus or covering the keypad`, async ({ request, page }) => {
    const { session } = await counter(request, 3);
    await page.setViewportSize({ width: 568, height: 320 });
    await visit(page, session.token, "/pos", locale);
    const ar = locale === "ar";
    const cash = page.locator("#cash-received");
    const status = page.getByTestId("ticket-add");
    const keypad = page.getByRole("button", { name: ar ? "فتح لوحة الأرقام" : "Open numeric keypad" });
    await page.getByRole("button", { name: /^(Water 1|مياه 1) / }).click();
    await page.getByTestId("show-pay").click();
    await cash.focus();
    for (const [item, quantity] of [[0, 1], [1, 2], [0, 2]]) {
      const barcode = "00030" + item;
      await page.keyboard.press("F9");
      await page.keyboard.type(barcode);
      await page.keyboard.press("Enter");
      await expect(status).toContainText((ar ? "مياه " : "Water ") + item);
      await expect(status).toContainText(barcode);
      await expect(status).toHaveText(new RegExp(quantity + "$"));
      await expect(status).toHaveAttribute("aria-live", "polite");
      await expect(cash).toBeFocused();
      await expect(cash).toHaveValue("");
    }
    await expect(page.locator(".till-amounts")).toContainText("12.00");
    for (const [width, height, scale] of [[568, 320, 100], [360, 390, 100], [320, 568, 125], [320, 390, 125], [360, 390, 125]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, scale);
      await expect(status).toBeInViewport({ ratio: 1 });
      // A visually hidden live region can still have a non-empty layout box.
      expect(await status.evaluate(el => {
        const box = el.getBoundingClientRect();
        return [...el.children].every(child => {
          const rect = child.getBoundingClientRect();
          return rect.width > 0 && child.scrollWidth <= child.clientWidth + 1 &&
            child.contains(document.elementFromPoint(rect.x + rect.width / 2, box.y + box.height / 2));
        });
      })).toBe(true);
      await expectTenderInView(page);
    }
    await page.keyboard.press("Tab");
    await expect(keypad).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    for (const name of ["2", "0", ar ? "تم" : "Done"]) {
      const key = dialog.getByRole("button", { name, exact: true });
      await expect(key).toBeInViewport({ ratio: 1 });
      await key.click();
    }
    await expect(cash).toHaveValue("20");
    await expect(page.getByTestId("change-due")).toContainText("8.00");
    await expectTenderInView(page);
    await page.locator(".pos-action-primary").click();
    await expect(page.locator("[data-receipt]")).toContainText("12.00");
  });

  test(`${locale} enlarged narrow Pay keeps the amount and actions visible before and after cash selection`, async ({ request, page }) => {
    const { session } = await counter(request);
    await visit(page, session.token, "/pos", locale);
    await page.getByRole("button", { name: /^(Water 0|مياه 0) / }).click();
    await page.setViewportSize({ width: 320, height: 390 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
    await page.getByTestId("show-pay").click();
    await expect(page.getByTestId("ticket-add")).toBeInViewport({ ratio: 1 });
    await expectTenderInView(page);
    await page.locator(".cash-chip").nth(1).click();
    await expect(page.getByTestId("change-due")).toContainText("7.00");
    await expect(page.locator(".pos-action-primary")).toBeEnabled();
    await expectTenderInView(page);
  });

  test(`${locale} short till keeps products usable and opens Pay before F8 can submit`, async ({ request, page }) => {
    const { session } = await counter(request);
    await page.setViewportSize({ width: 568, height: 320 });
    await visit(page, session.token, "/pos", locale);
    const search = page.locator(".till-products [data-barcode]");
    const pay = page.getByTestId("show-pay");
    const cash = page.locator("#cash-received");
    const water = page.getByRole("button", { name: /^(Water 0|مياه 0) / });
    await expect(search).toBeInViewport({ ratio: 1 });
    await search.fill("000300");
    await expect(water).toBeEnabled();
    await expect(water).toBeInViewport({ ratio: 1 });
    await water.click();
    await expect(pay).toBeInViewport({ ratio: 1 });
    await pay.click();
    await expectTenderInView(page);
    await cash.fill("١٠");
    await expect(page.getByTestId("change-due")).toContainText("7.00");
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(pay).toBeHidden();
    await expect(page.getByTestId("ticket-lines")).toBeInViewport({ ratio: 1 });
    await expect(cash).toBeFocused();
    await page.setViewportSize({ width: 360, height: 390 });
    await expect(pay).toHaveAttribute("aria-pressed", "true");
    await expect(cash).toBeFocused();
    await expectTenderInView(page);
    await page.getByTestId("show-ticket").click();
    await expect(page.getByTestId("ticket-lines")).toBeInViewport({ ratio: 1 });
    await expect(cash).toBeHidden();
    let posts = 0;
    page.on("request", request => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/orders")) posts++;
    });
    for (const source of ["ticket", "products"]) {
      if (source === "products") {
        await page.keyboard.press("F2");
        await expect(search).toBeFocused();
        await expect(search).toHaveValue("000300");
      }
      await page.keyboard.press("F8");
      await expect(pay).toHaveAttribute("aria-pressed", "true");
      await expect(cash).toHaveValue("10");
      await expectTenderInView(page);
      expect(posts).toBe(0);
    }
    await page.keyboard.press("F8");
    await expect(page.locator("[data-receipt]")).toContainText("7.00");
    expect(posts).toBe(1);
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
        const labels = page.locator(".till-amounts > div > span");
        await expect(labels).toHaveCount(2);
        for (const label of await labels.all()) {
          await expect(label).toBeInViewport({ ratio: 1 });
          expect(await label.evaluate(el => {
            const box = el.getBoundingClientRect();
            return box.height >= parseFloat(getComputedStyle(el).fontSize) &&
              el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
              box.bottom <= el.nextElementSibling!.getBoundingClientRect().top + 1;
          })).toBe(true);
        }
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
      await expect(cash).toBeFocused();
      if (height <= 390) await expect(page.getByTestId("show-pay")).toHaveAttribute("aria-pressed", "true");
      else {
        await expect(page.getByTestId("show-pay")).toBeHidden();
        await expect(page.getByTestId("ticket-lines")).toBeInViewport({ ratio: 1 });
      }
      await expectTenderInView(page);
      await expect(page.getByTestId("change-due")).toContainText("9.25");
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
