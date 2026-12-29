import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { expectWholeWords } from "./whole-words";
import { base, shop, visit } from "./shop";

async function readableAmounts(page: Page, selector: string) {
  return page.locator(selector).evaluateAll(nodes => nodes.flatMap(node => {
    const text = document.createRange();
    text.selectNodeContents(node);
    const boxes = Array.from(text.getClientRects()).filter(rect => rect.width > 0);
    if (!boxes.length) return [];
    const box = text.getBoundingClientRect();
    const split = boxes.some(rect => Math.abs(rect.top - boxes[0].top) > rect.height / 2);
    let clipped = box.left < -1 || box.right > innerWidth + 1;
    for (let p = node.parentElement; p; p = p.parentElement) {
      const parent = p.getBoundingClientRect();
      if (getComputedStyle(p).overflowX !== "visible" && (box.left < parent.left - 1 || box.right > parent.right + 1)) clipped = true;
    }
    return split || clipped ? [node.textContent] : [];
  }));
}

async function startTill(page: Page, request: APIRequestContext, locale: "en" | "ar", price: number) {
  const { session, headers } = await shop(request, "blank");
  let drawerId: string;
  for (const [url, data] of [
    ["/cash-sessions", { openingFloat: 0 }],
    ["/products", { name: "Wholesale lot", nameAr: "دفعة جملة", unit: "piece", active: true, price }],
  ] as const) {
    const response = await request.post(base + url, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    if (url === "/cash-sessions") drawerId = (await response.json()).data.id;
  }
  await visit(page, session.token, "/pos", locale);
  await page.locator(".till-grid button").first().waitFor({ state: "visible" });
  return async () => (await (await request.get(base + "/cash-sessions/" + drawerId + "/stats", { headers })).json()).data;
}

async function setScale(page: Page, scale: number) {
  await page.evaluate(async value => {
    document.documentElement.style.fontSize = value + "%";
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, scale);
}

// Model a keyboard that covers the bottom of the layout without resizing it.
// Playwright's touch emulation does not open the OS keyboard.
async function keyboardInset(page: Page, pixels: number) {
  await page.evaluate(inset => {
    const view = window.visualViewport!;
    if (inset) Object.defineProperty(view, "height", { configurable: true, value: innerHeight - inset });
    else Reflect.deleteProperty(view, "height");
    view.dispatchEvent(new Event("resize"));
  }, pixels);
}

for (const locale of ["ar", "en"] as const) {
  test(`large till totals, discounts and change stay intact at enlarged text · ${locale}`, async ({ page, request, browserName }) => {
    test.setTimeout(60000);
    await startTill(page, request, locale, 5678901234.25);
    await page.locator(".till-grid button").first().click();
    await page.locator(".till-line").getByRole("button", { name: /^(خصم|Discount)/ }).click();
    await page.locator("#controlled-discount-value").fill("123456789.89");
    await page.getByRole("button", { name: /تطبيق الخصم|Apply discount/ }).click();
    const cash = page.locator("#cash-received");
    await cash.fill("9000000000.00");
    await expect(page.getByTestId("change-due")).toContainText("3,444,555,555.64");
    await expect(page.locator(".till-amounts")).toContainText("5,555,444,444.36");
    await expect(page.locator(".till-amounts small")).toContainText("123,456,789.89");
    for (const [width, height] of [[1366, 768], [768, 1024], [640, 360], [390, 844], [320, 568]]) {
      await page.setViewportSize({ width, height });
      for (const scale of [125, 150, 200]) {
        await setScale(page, scale);
        const key = `${locale}-${width}-${scale}`;
        const ticket = page.getByTestId("show-ticket");
        if (await ticket.isVisible()) {
          if (await page.locator(".till-switch").getAttribute("data-pane") !== "products") {
            await page.locator(".till-switch button").first().click();
          }
          await expect(page.locator(".till-grid .till-price")).toBeVisible();
          expect.soft(await readableAmounts(page, ".till-grid .till-price, .till-switch bdi"), key).toEqual([]);
          await ticket.click();
        }
        const lines = ".till-line .num, .till-line-name [dir=ltr], .till-switch bdi, .till-grid .till-price";
        await expect(page.locator(".till-line")).toBeVisible();
        expect.soft(await readableAmounts(page, lines), key).toEqual([]);
        const pay = page.getByTestId("show-pay");
        if (await pay.isVisible()) {
          const before = await pay.boundingBox();
          await pay.click();
          await expect(pay).toHaveAttribute("aria-pressed", "true");
          expect(await pay.boundingBox()).toEqual(before);
        }
        await expect(cash).toBeVisible();
        const money = ".till-amounts bdi";
        const issues = await readableAmounts(page, money);
        const overflow = await cash.evaluate(input => input.scrollWidth - input.clientWidth);
        const amounts = page.locator(".till-amounts");
        await amounts.evaluate(el => {
          const panel = el.closest(".till-ticket")!;
          panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top;
        });
        await expect(amounts).toBeInViewport({ ratio: 1 });
        if (process.env.POS_EVIDENCE_DIR && browserName === "chromium") {
          await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/money-" + key + ".png", animations: "disabled" });
        }
        await cash.evaluate(el => {
          const panel = el.closest(".till-ticket")!;
          panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 10;
        });
        await expect(cash).toBeInViewport({ ratio: 1 });
        if (process.env.POS_EVIDENCE_DIR && browserName === "chromium" && width === 640) {
          await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/entry-" + key + ".png", animations: "disabled" });
        }
        await expect(page.locator(".pos-action-primary")).toBeEnabled();
        expect.soft(issues, key).toEqual([]);
        expect.soft(overflow, key).toBeLessThanOrEqual(1);
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), key).toBeLessThanOrEqual(0);
      }
    }
  });
}

test.describe("touch checkout", () => {
  test.use({ hasTouch: true });

  for (const locale of ["ar", "en"] as const) {
    test(`search and navigation fit the till at every text size · ${locale}`, async ({ page, request, browserName }) => {
      test.setTimeout(60000);
      await startTill(page, request, locale, 100);
      const field = page.locator(".till-search > div").first();
      const input = field.locator("input");
      for (const [width, height] of [[1366, 768], [640, 360], [320, 568]]) {
        await page.setViewportSize({ width, height });
        for (const scale of [100, 112, 125, 150, 200]) {
          await test.step(`${width} at ${scale}%`, async () => {
            await setScale(page, scale);
            const tasks = page.locator(".rail-task:visible");
            expect(await tasks.count()).toBeGreaterThanOrEqual(width === 1366 ? 7 : 4);
            for (const task of await tasks.all()) {
              await task.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
              await expectWholeWords(task, (await task.textContent())!.trim());
            }
            for (const tab of await page.locator(".till-switch button:visible").all()) {
              await expectWholeWords(tab, (await tab.innerText()).trim());
            }
            expect(await page.locator(".till-results").evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(44);
            const all = page.locator(".till-category-strip button").first();
            await expectWholeWords(all, locale === "ar" ? "جميع الأقسام" : "All categories");
            await page.keyboard.press("F2");
            await expect(input).toBeFocused();
            for (const filled of [false, true]) {
              if (filled) await input.fill(locale === "ar" ? "جملة" : "lot");
              await expect(field.locator(filled ? "button" : ".lucide-search")).toHaveCount(filled ? 2 : 1);
              await expect(field).toBeInViewport({ ratio: 1 });
              expect(await field.evaluate(el => {
                const box = el.querySelector("label")!.getBoundingClientRect();
                const text = el.querySelector("input")!.getBoundingClientRect();
                const ends = Array.from(el.querySelectorAll(":scope > svg, :scope > button"));
                return ends.length === 2 && ends.every(control => {
                  const r = control.getBoundingClientRect();
                  return r.width > 0 && r.height > 0 && r.left >= box.left && r.right <= box.right &&
                    r.top >= box.top && r.bottom <= box.bottom && Math.abs(r.top + r.bottom - box.top - box.bottom) <= 2 &&
                    (r.right <= text.left || r.left >= text.right) &&
                    (!control.matches("button") || (r.width >= 44 && r.height >= 44 &&
                      control.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))));
                });
              })).toBe(true);
            }
            if (scale === 200 && process.env.POS_EVIDENCE_DIR && (browserName === "chromium" || width === 640)) {
              const prefix = browserName === "webkit" ? "catalog-webkit-" : "catalog-";
              await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + prefix + locale + "-" + width + ".png" });
            }
            await field.locator("button").first().tap();
            await expect(input).toHaveValue("");
            await expect(input).toBeFocused();
            if (scale === 200) {
              await field.locator("button").last().tap();
              await expect(page.locator("#barcode-manual")).toBeVisible();
              await page.keyboard.press("Escape");
              await expect(page.getByRole("dialog")).toBeHidden();
            }
          });
        }
      }
    });

    for (const [width, height] of [[320, 568], [568, 320], [600, 360], [640, 360]]) {
      test(`discounted sale by touch at 200% · ${locale} ${width}×${height}`, async ({ page, request, browserName }) => {
        const compact = width === 568;
        const stats = await startTill(page, request, locale, compact ? 50 : 100);
        const product = page.locator(".till-grid button").first();
        if (compact) {
          await page.setViewportSize({ width, height });
          await setScale(page, 200);
          // The addition banner must leave the next product reachable.
          for (const quantity of [1, 2]) {
            await product.tap();
            await expect(product.locator(".till-quantity")).toContainText(String(quantity));
            expect(await page.locator(".till-results").evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(44);
          }
          await page.getByTestId("show-ticket").tap();
        } else {
          await product.tap();
        }
        await page.locator(".till-line").getByRole("button", { name: /^(خصم|Discount)/ }).tap();
        await page.locator("#controlled-discount-value").fill("10");
        await page.getByRole("button", { name: /تطبيق الخصم|Apply discount/ }).tap();
        if (!compact) {
          await page.setViewportSize({ width, height });
          await setScale(page, 200);
        }
        const pay = page.getByTestId("show-pay");
        const buttonBefore = await pay.boundingBox();
        await pay.tap();
        await expect(pay).toHaveAttribute("aria-pressed", "true");
        expect(await pay.boundingBox()).toEqual(buttonBefore);
        const cash = page.locator("#cash-received");
        const finish = page.locator(".pos-action-primary");
        const amounts = page.locator(".till-amounts");
        await expect(amounts.locator("small > bdi")).toContainText("10.00");
        await expect(amounts.locator("div > bdi:visible")).toHaveCount(1);
        await expect(amounts.locator("div > bdi:visible")).toContainText("90.00");
        await expect(page.getByTestId("change-due")).toHaveCount(0);
        await expect(finish).toBeDisabled();
        if (process.env.POS_EVIDENCE_DIR && browserName === "chromium") await page.screenshot({
          path: process.env.POS_EVIDENCE_DIR + "/untouched-" + locale + "-" + width + ".png",
        });
        await cash.tap();
        const offsets = () => page.locator("#cash-received, .pos-action-primary").evaluateAll(
          nodes => nodes.map(n => (n as HTMLElement).offsetTop));
        const before = await offsets();
        await cash.fill("50");
        await expect(page.getByTestId("change-due")).toContainText("40.00");
        await expect(finish).toBeDisabled();
        expect(await offsets()).toEqual(before);
        await cash.fill("100");
        await expect(page.getByTestId("change-due")).toContainText("10.00");
        await expect(finish).toBeEnabled();
        expect(await offsets()).toEqual(before);
        if (width === 568 || width === 320) {
          await keyboardInset(page, width === 568 ? 150 : 230);
          await expect(cash).toBeFocused();
          await expect(cash).toBeInViewport({ ratio: 1 });
          expect(await cash.evaluate(el => el.getBoundingClientRect().bottom <= window.visualViewport!.height)).toBe(true);
          await keyboardInset(page, 0);
          await expect(cash).toBeFocused();
          expect(await offsets()).toEqual(before);
        }
        await expect(amounts).toBeInViewport({ ratio: 1 });
        if (process.env.POS_EVIDENCE_DIR) await page.screenshot({
          path: process.env.POS_EVIDENCE_DIR + "/sale-" + browserName + "-" + locale + "-" + width + ".png",
        });
        const ticket = page.locator(".pos-canvas");
        const panel = (await ticket.boundingBox())!;
        // Swipe beside the focused number input. A drag on the input can select digits instead.
        const x = locale === "ar" ? panel.x + 22 : panel.x + panel.width - 22;
        const button = (await finish.boundingBox())!;
        if (button.y + button.height > panel.y + panel.height) {
          if (browserName === "chromium") {
            const touch = await page.context().newCDPSession(page);
            try {
              const point = (f: number) => [{ x, y: panel.y + panel.height * f }];
              // Portrait can wrap the change caption. Landscape needs at most one swipe.
              const top = await ticket.evaluate(el => el.scrollTop);
              for (let swipe = 0; swipe < (width > height ? 1 : 2); swipe++) {
                await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(.9) });
                for (const f of [.75, .6, .45, .3, .15]) {
                  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(f) });
                }
                await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
                if (!swipe) await expect.poll(() => ticket.evaluate(el => el.scrollTop)).toBeGreaterThan(top);
                if (await ticket.evaluate(el => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)) break;
              }
            } finally { await touch.detach(); }
          } else {
            // Playwright exposes touch taps but no WebKit swipe API.
            await page.mouse.move(x, panel.y + panel.height / 2);
            await page.mouse.wheel(0, 2 * panel.height);
          }
        }
        await expect(finish).toBeInViewport({ ratio: 1 });
        const review = page.locator(".till-amounts > div, .till-cash label, #cash-received");
        await expect(review).toHaveCount(4);
        for (const part of await review.all()) await expect(part).toBeInViewport({ ratio: 1 });
        await expect(cash).toHaveValue("100");
        await expect(page.getByTestId("counter-identity")).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
        expect(await readableAmounts(page, ".cash-chip bdi")).toEqual([]);
        if (process.env.POS_EVIDENCE_DIR) await page.screenshot({
          path: process.env.POS_EVIDENCE_DIR + "/finish-" + browserName + "-" + locale + "-" + width + ".png",
        });
        const target = await finish.evaluate(button => {
          const box = button.getBoundingClientRect();
          const xs = [box.left + 8, box.left + box.width / 2, box.right - 8];
          const ys = [box.top + 8, box.top + box.height / 2, box.bottom - 8];
          if (box.width < 44 || box.height < 48 ||
            !xs.every(x => ys.every(y => button.contains(document.elementFromPoint(x, y))))) throw Error("Obstructed Finish");
          return { x: xs[1], y: ys[1] };
        });
        const posted = page.waitForResponse(r => r.url().endsWith("/orders") && r.request().method() === "POST");
        await page.touchscreen.tap(target.x, target.y);
        const receipt = (await (await posted).json()).data;
        expect(receipt).toMatchObject({ total: 90, payments: [{ method: "cash", amount: 90, tenderedAmount: 100, changeAmount: 10 }] });
        await expect(page.locator("[data-receipt]")).toContainText(receipt.receiptNumber);
        expect(await stats()).toMatchObject({ orders: 1, totalSales: 90, expectedCash: 90 });
      });
    }
  }
});
