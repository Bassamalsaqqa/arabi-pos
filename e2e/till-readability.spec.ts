import { expect, test, type Page } from "@playwright/test";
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

for (const locale of ["ar", "en"] as const) {
  test(`large till totals, discounts and change stay intact at enlarged text · ${locale}`, async ({ page, request }) => {
    test.setTimeout(60000);
    const { session, headers } = await shop(request, "blank");
    for (const [url, data] of [
      ["/cash-sessions", { openingFloat: 0 }],
      ["/products", { name: "Wholesale lot", nameAr: "دفعة جملة", unit: "piece", active: true, price: 5678901234.25 }],
    ] as const) {
      const response = await request.post(base + url, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.ok(), await response.text()).toBeTruthy();
    }
    await visit(page, session.token, "/pos", locale);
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
        await page.evaluate(async value => {
          document.documentElement.style.fontSize = value + "%";
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, scale);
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
        if (await page.getByTestId("show-pay").isVisible()) await page.getByTestId("show-pay").click();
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
        if (process.env.POS_EVIDENCE_DIR) {
          await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/money-" + key + ".png", animations: "disabled" });
        }
        await cash.evaluate(el => {
          const panel = el.closest(".till-ticket")!;
          panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 10;
        });
        await expect(cash).toBeInViewport({ ratio: 1 });
        if (process.env.POS_EVIDENCE_DIR && width === 640) {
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
