import { expect, test, type Locator, type Page } from "@playwright/test";
import { base } from "./shop";
import { prepare } from "./till";

// Locator.click/tap can scroll a clipped control into view before interacting.
async function tap(page: Page, button: Locator) {
  await expect(button).toBeEnabled();
  await expect(button).toBeInViewport({ ratio: 1 });
  const { x, y } = await button.evaluate(el => {
    const box = el.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await page.touchscreen.tap(x, y);
}

async function checkKeys(dialog: Locator) {
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const issues = await dialog.evaluate(el => {
    const failures: string[] = [];
    if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) failures.push("scrolling required");
    for (const button of el.querySelectorAll("button")) {
      const box = button.getBoundingClientRect();
      if (box.width < 44 || box.height < 44 ||
          !button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) {
        failures.push(button.getAttribute("aria-label") || button.textContent || "unlabeled");
      }
    }
    return failures;
  });
  expect(issues).toEqual([]);
}

test.describe("touch tender", () => {
  test.use({ hasTouch: true, isMobile: true });

  const screens = [
    [320, 568, 125], [568, 320, 100], [640, 360, 100],
    [740, 360, 125], [800, 600, 100], [1024, 600, 125],
  ];
  const variants = [["ar", "no-preference"], ["en", "no-preference"], ["ar", "reduce"], ["en", "reduce"]] as const;
  for (const [width, height, scale] of screens) {
    for (const [locale, reducedMotion] of variants) {
      const reduced = reducedMotion === "reduce";
      const title = `${locale} ${width}×${height} at ${scale}% text returns 7 from 10`;
      test(title + (reduced ? " · reduced motion" : ""), async ({ page, request, browserName }) => {
        await page.emulateMedia({ reducedMotion });
        const { stats, headers, drawer } = await prepare(request, page);
        expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(reduced);
        const ar = locale === "ar";
        await tap(page, page.getByRole("button", { name: "العربية", exact: true }));
        await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
        if (!ar) {
          await tap(page, page.getByRole("button", { name: "English", exact: true }));
          await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
        }
        await page.setViewportSize({ width, height });
        await page.evaluate(size => {
          document.documentElement.style.fontSize = size + "%";
          // Let the till's ResizeObserver select its panes before choosing Ticket or Pay.
          return new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        }, scale);
        const pay = page.getByTestId("show-pay");
        const ticket = page.getByTestId("show-ticket");
        const separate = await pay.isVisible();
        await expect(page.locator(".till-workspace")).toHaveAttribute("data-separate", String(separate));
        if (separate) await tap(page, pay);
        else if (await ticket.isVisible()) await tap(page, ticket);
        await tap(page, page.getByRole("button", { name: ar ? "فتح لوحة الأرقام" : "Open numeric keypad" }));

        const dialog = page.getByRole("dialog", { name: ar ? "لوحة الأرقام" : "Numeric keypad" });
        const key = (name: string) => dialog.getByRole("button", { name, exact: true });
        const output = dialog.locator("output");
        await expect(output).toHaveText("0");
        await checkKeys(dialog);
        const zero = await key("0").boundingBox();
        const decimal = ar ? "فاصلة عشرية" : "Decimal point";
        for (const [label, value] of [
          ["9", "9"], [ar ? "مسح" : "Clear", "0"], ["1", "1"], ["2", "12"],
          [ar ? "حذف" : "Backspace", "1"], ["0", "10"], [decimal, "10."],
          [decimal, "10."], ["0", "10.0"], ["0", "10.00"],
        ]) {
          await tap(page, key(label));
          await expect(output).toHaveText(value);
        }
        await checkKeys(dialog);
        expect(await key("0").boundingBox()).toEqual(zero);
        if (process.env.POS_EVIDENCE_DIR) await page.screenshot({
          path: process.env.POS_EVIDENCE_DIR + `/keypad-${browserName}-${locale}-${width}${reduced ? "-reduced" : ""}.png`,
        });
        let submissions = 0;
        page.on("request", req => {
          if (req.method() === "POST" && req.url().endsWith("/api/v1/orders")) submissions++;
        });
        // Capture the first frame on the device, even when the test runner is slow to observe dismissal.
        const probe = await dialog.evaluateHandle(keypad => {
          const hitsCheckout = () => {
            const sale = document.querySelector(".pos-action-primary")!;
            const box = sale.getBoundingClientRect();
            return sale.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          };
          const firstFrame = new Promise<boolean>(resolve => {
            const sample = () => {
              if (keypad.isConnected) requestAnimationFrame(sample);
              else resolve(hitsCheckout());
            };
            requestAnimationFrame(sample);
          });
          return { firstFrame, hitsCheckout };
        });
        await tap(page, key(ar ? "تم" : "Done"));
        await expect(dialog).toBeHidden();
        const immediate = await probe.evaluate(p => p.hitsCheckout());
        const firstFrame = await probe.evaluate(p => p.firstFrame);
        await probe.dispose();
        expect({ firstFrame, immediate }).toEqual({ firstFrame: true, immediate: true });
        await expect(page.locator("#cash-received")).toHaveValue("10.00");
        const change = page.getByTestId("change-due");
        await expect(change).toContainText("7.00");
        await expect(change).toBeInViewport({ ratio: 1 });
        expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
        expect(submissions, "Done must not submit the sale").toBe(0);
        const posted = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
        await tap(page, page.locator(".pos-action-primary"));
        const sale = (await (await posted).json()).data;
        expect(sale).toMatchObject({
          total: 3, payments: [{ method: "cash", amount: 3, tenderedAmount: 10, changeAmount: 7 }],
        });
        await expect(page.locator("[data-receipt]")).toContainText("7.00");
        expect(submissions).toBe(1);
        const report = await request.get(base + "/cash-sessions/" + drawer.id + "/report", { headers });
        expect(report.ok()).toBeTruthy();
        expect((await report.json()).data).toMatchObject({
          stats: { orders: 1, expectedCash: 3, totalSales: 3 },
          events: [
            { type: "opening_float", amount: 0 },
            { type: "sale", sourceType: "payment", sourceId: sale.payments[0].id, amount: 3 },
          ],
        });
      });
    }
  }
});

test("desktop keypad keeps keyboard focus and blocks F8 until dismissed", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  const cash = page.locator("#cash-received");
  const trigger = page.getByRole("button", { name: "Open numeric keypad" });
  await cash.fill("1");
  await cash.press("Tab");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Numeric keypad" });
  await dialog.getByRole("button", { name: "0", exact: true }).press("Enter");
  await expect(dialog.locator("output")).toHaveText("10");
  await page.keyboard.press("F8");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(cash).toHaveValue("10");
  expect(await stats()).toMatchObject({ orders: 0 });
  await page.keyboard.press("F8");
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
});
