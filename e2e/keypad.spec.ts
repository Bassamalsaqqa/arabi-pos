import { devices, expect, test, type Locator, type Page } from "@playwright/test";
import { base } from "./shop";
import { pause, prepare } from "./till";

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

async function checkActions(page: Page) {
  const actions = page.locator(".pos-action-primary, .pos-action-secondary");
  await expect(actions).toHaveCount(4);
  for (const button of await actions.all()) await expect(button).toBeInViewport({ ratio: 1 });
  const issues = await actions.evaluateAll(buttons => buttons.flatMap(button => {
    const box = button.getBoundingClientRect();
    const height = button.matches(".pos-action-primary") ? 48 : 44;
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return box.width < 44 || box.height < height || !button.contains(hit) ||
      button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1
      ? [button.textContent] : [];
  }));
  expect(issues).toEqual([]);
}

test.describe("touch tender", () => {
  test.use({ hasTouch: true, isMobile: true });

  const restores = [
    [568, 320, 100, false], [360, 390, 125, true], [320, 568, 125, true], [740, 460, 125, true],
  ] as const;
  for (const [width, height, scale, earlyTap] of restores) for (const locale of ["ar", "en"] as const) {
    test(`${locale} Pay stays under the finger as the restored till finishes loading · ${width}×${height} at ${scale}%`, async ({ page, request }) => {
      const { stats } = await prepare(request, page);
      await page.evaluate(lang => localStorage.setItem("pos.locale", lang), locale);
      await page.setViewportSize({ width, height });
      const store = pause();
      await page.route("**/api/v1/store", async route => {
        await store.gate;
        await route.continue();
      });
      const till = page.locator(".pos-canvas");
      const loading = page.locator(".pos-canvas > p[role=status]");
      const pay = page.getByTestId("show-pay");
      let before;
      try {
        await page.reload();
        await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, scale);
        await expect(till).toHaveAttribute("data-scan-ready", "false");
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
        await expect(page.locator(".till-switch ~ p[role=status]").first()).toBeVisible();
        await expect(page.locator(".till-workspace")).toHaveAttribute("data-separate", "true");
        await expect(pay).toBeInViewport({ ratio: 1 });
        // Exercise a fallback-to-webfont swap even if the browser cached the font before reload.
        const fallback = width === 320 && locale === "en"
          ? await page.addStyleTag({ content: ".till-switch button { font-family: system-ui; }" })
          : null;
        before = await pay.boundingBox();
        if (earlyTap) {
          await tap(page, pay);
          await expect(pay).toHaveAttribute("aria-pressed", "true");
          expect(await pay.boundingBox()).toEqual(before);
          await expect(loading.first()).toBeInViewport({ ratio: 1 });
          await expect(page.locator(".till-payment")).toBeHidden();
        }
        if (fallback) {
          await fallback.evaluate(el => el.remove());
          await page.evaluate(() => document.fonts.ready);
          expect(await pay.boundingBox()).toEqual(before);
        }
      } finally {
        store.release();
      }
      if (!before) throw new Error("Pay has no touch target");
      await expect(till).toHaveAttribute("data-scan-ready", "true");
      await expect(loading).toHaveCount(0);
      await expect(pay).toHaveAttribute("aria-pressed", String(earlyTap));
      expect(await pay.boundingBox()).toEqual(before);
      if (!earlyTap) await page.touchscreen.tap(before.x + before.width / 2, before.y + before.height / 2);
      await expect(pay).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#cash-received")).toBeEnabled();
      await expect(page.locator(".pos-action-secondary:enabled")).toHaveCount(3);
      await checkActions(page);
      const methods = locale === "ar" ? "طرق أخرى" : "Other methods";
      await tap(page, page.getByRole("button", { name: methods, exact: true }));
      const dialog = page.getByRole("dialog", { name: methods });
      await expect(dialog).toBeVisible();
      await tap(page, dialog.locator("[data-popup-close]"));
      await expect(dialog).toBeHidden();
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
    });
  }

  for (const [width, height, scale] of [[360, 390, 125], [568, 320, 100]] as const) {
    for (const locale of ["ar", "en"] as const) {
      test(`${locale} compact cash correction separates the amount due from the prior entry · ${width}×${height} at ${scale}%`, async ({ page, request, browserName }) => {
        const { stats } = await prepare(request, page);
        const ar = locale === "ar";
        if (ar) await tap(page, page.getByRole("button", { name: "العربية", exact: true }));
        await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
        await page.setViewportSize({ width, height });
        await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, scale);
        await expect(page.locator(".till-workspace")).toHaveAttribute("data-separate", "true");
        await tap(page, page.getByTestId("show-pay"));
        const cash = page.locator("#cash-received");
        await cash.fill("10.00");
        await expect(page.getByTestId("change-due")).toContainText("7.00");
        await cash.fill("");
        const amounts = page.locator(".till-amounts");
        const due = ar ? "المطلوب" : "Amount due";
        const previous = ar ? "المبلغ السابق" : "Previous entry";
        await expect(amounts.locator("span")).toHaveText([due, previous]);
        await expect(amounts.locator("bdi")).toContainText(["3.00", "10.00"]);
        await expect(amounts).toBeInViewport({ ratio: 1 });
        await expect(page.getByTestId("change-due")).toHaveCount(0);
        await expect(page.locator(".pos-action-primary")).toBeDisabled();
        const none = page.getByRole("button", { name: ar ? "ما استلمت نقد" : "No cash taken", exact: true });
        if (process.env.POS_EVIDENCE_DIR) await page.screenshot({
          path: process.env.POS_EVIDENCE_DIR + `/correction-${browserName}-${locale}-${width}.png`,
        });
        // No locator scrolling or swipe should be needed to discover the decision.
        await expect(none).toBeInViewport({ ratio: 1 });
        const warning = ar ? "لا تدفع أي مبلغ" : "Don’t pay out any cash";
        const guidance = page.locator(".till-payment [role=status]").filter({ hasText: warning });
        await expect(guidance).toBeInViewport({ ratio: 1 });
        // Arabic glyphs can cross the bounds of a fully visible line box.
        const headroom = await amounts.evaluate(el => {
          const ticket = el.closest(".till-ticket")!;
          return el.getBoundingClientRect().top - ticket.getBoundingClientRect().top - ticket.clientTop;
        });
        expect(headroom).toBeGreaterThanOrEqual(6);
        const action = (await none.boundingBox())!;
        expect((await guidance.boundingBox())!.y - action.y - action.height).toBeGreaterThanOrEqual(10);
        expect(await none.evaluate(button => {
          const box = button.getBoundingClientRect();
          return box.height >= 44 && box.width >= 44 &&
            button.scrollHeight <= button.clientHeight + 1 && button.scrollWidth <= button.clientWidth + 1 &&
            button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        })).toBe(true);
        await tap(page, none);
        const dialog = page.getByRole("alertdialog");
        await expect(dialog).toContainText(due);
        await expect(dialog).toContainText(warning);
        await expect(dialog).toContainText(ar ? "رح ينمسح المبلغ السابق" : "This clears the previous entry");
        await expect(dialog.locator("bdi")).toContainText(["3.00", "10.00"]);
        const cancel = dialog.getByRole("button", { name: ar ? "إلغاء" : "Cancel" });
        await expect(cancel).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(none).toBeFocused();
        await expect(amounts.locator("bdi")).toContainText(["3.00", "10.00"]);
        if (browserName === "chromium" && width === 360) {
          const panel = (await page.locator(".till-ticket").boundingBox())!;
          const point = (fraction: number) => [{ x: panel.x + panel.width / 2, y: panel.y + panel.height * fraction }];
          const touch = await page.context().newCDPSession(page);
          try {
            await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(0.85) });
            for (const position of [0.75, 0.65, 0.55, 0.45]) {
              await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(position) });
            }
            await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          } finally { await touch.detach(); }
          await expect.poll(() => page.locator(".till-ticket").evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        }
        expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
      });

      test(`${locale} price review stays reachable below a shift warning · ${width}×${height} at ${scale}%`, async ({ page, request }) => {
        const { drawer, headers, post, product, stats } = await prepare(request, page);
        await post("/cash-sessions/" + drawer.id + "/close", { review: (await stats()).review, closingAmount: 0 });
        const next = await post("/cash-sessions", { openingFloat: 0 });
        const updated = await request.patch(base + "/products/" + product.id, { headers, data: { price: 4 } });
        expect(updated.ok(), await updated.text()).toBeTruthy();
        await page.evaluate(lang => localStorage.setItem("pos.locale", lang), locale);
        await page.setViewportSize({ width, height });
        await page.reload();
        await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, scale);

        const ar = locale === "ar";
        await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
        const resume = page.getByRole("button", { name: ar ? "متابعة في الوردية الحالية" : "Continue in this shift" });
        const changes = page.locator("section[role=alert]").filter({ hasText: "Still water" });
        await expect(resume).toBeVisible();
        await expect(changes.locator("s")).toContainText("3.00");
        await expect(changes).toContainText("4.00");
        // Only scroll the two user-scrollable regions. A locator click can also scroll clipped ancestors.
        await changes.evaluate(el => {
          const main = el.closest("main")!;
          main.scrollBy(0, el.getBoundingClientRect().top - main.getBoundingClientRect().top);
          el.scrollTop = el.scrollHeight;
        });
        await tap(page, changes.getByRole("button", { name: ar ? "اعتماد الأسعار الحالية" : "Accept current prices" }));
        await expect(changes).toHaveCount(0);
        await page.getByRole("main").evaluate(el => { el.scrollTop = 0; });
        await tap(page, resume);
        await expect(resume).toHaveCount(0);
        const ticket = page.getByTestId("show-ticket");
        const total = ticket.locator("bdi");
        await expect(ticket).toHaveAttribute("aria-pressed", "false");
        await expect(total).toContainText("4.00");
        await expect(total).toBeInViewport({ ratio: 1 });
        await tap(page, ticket);
        await expect(ticket).toHaveAttribute("aria-pressed", "true");
        await expect(total).toContainText("4.00");
        await expect(total).toBeInViewport({ ratio: 1 });
        await tap(page, page.getByTestId("show-pay"));
        await expect(page.locator("#cash-received")).toBeEnabled();
        const current = await request.get(base + "/cash-sessions/" + next.id + "/stats", { headers });
        expect((await current.json()).data).toMatchObject({ orders: 0, expectedCash: 0 });
      });
    }
  }

  const screens = [
    [320, 568, 125], [360, 390, 125], [568, 320, 100], [640, 360, 100],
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
        const open = page.getByRole("button", { name: ar ? "فتح لوحة الأرقام" : "Open numeric keypad" });
        await tap(page, open);

        const dialog = page.getByRole("dialog", { name: ar ? "لوحة الأرقام" : "Numeric keypad" });
        const key = (name: string) => dialog.getByRole("button", { name, exact: true });
        const output = dialog.locator("output");
        await expect(output).toHaveText("0");
        await checkKeys(dialog);
        const zero = await key("0").boundingBox();
        // A tap can land in the first layout after the duplicate-point warning
        // clears, before a later boundingBox() sees the settled title.
        const restored = await key("0").evaluateHandle(button => {
          const output = button.closest('[role="dialog"]')!.querySelector("output")!;
          const positions: number[] = [];
          const observer = new MutationObserver(() => {
            if (output.textContent !== "10.0") return;
            positions.push(button.getBoundingClientRect().y);
            observer.disconnect();
          });
          observer.observe(output, { childList: true, characterData: true, subtree: true });
          return positions;
        });
        const decimal = ar ? "فاصلة عشرية" : "Decimal point";
        for (const [label, value] of [
          ["9", "9"], [ar ? "مسح" : "Clear", "0"], ["1", "1"], ["2", "12"],
          [ar ? "حذف" : "Backspace", "1"], ["0", "10"], [decimal, "10."],
          [decimal, "10."], ["0", "10.0"], ["0", "10.00"], ["9", "10.00"],
        ]) {
          await tap(page, key(label));
          await expect(output).toHaveText(value);
        }
        expect(await restored.jsonValue()).toEqual([zero!.y]);
        await restored.dispose();
        await expect(dialog.getByRole("alert")).toContainText(ar ? "منزلتين" : "2 decimals");
        await checkKeys(dialog);
        expect(await key("0").boundingBox()).toEqual(zero);
        if (width === 800 || width === 568) {
          // Check the last zero through a focus change and a held press, including
          // the pressed state that a quick tap can miss between rendered frames.
          const digit = key("0");
          await digit.focus();
          await page.keyboard.press("Tab");
          await expect(key(ar ? "حذف" : "Backspace")).toBeFocused();
          const refreshed = page.waitForResponse("**/api/v1/auth/me");
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          expect((await refreshed).ok()).toBeTruthy();
          await expect(output).toHaveText("10.00");
          await page.keyboard.press("Enter");
          await expect(output).toHaveText("10.0");
          await page.keyboard.press("Shift+Tab");
          await expect(digit).toBeFocused();
          await page.keyboard.down("Space");
          try {
            await digit.evaluate(async el => { await Promise.all(el.getAnimations().map(a => a.finished)); });
            expect(await digit.boundingBox()).toEqual(zero);
          } finally {
            await page.keyboard.up("Space");
          }
          await expect(output).toHaveText("10.00");
          await tap(page, key("9"));
          await expect(dialog.getByRole("alert")).toContainText(ar ? "منزلتين" : "2 decimals");
        }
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
        if (width === 800 || width === 568) await expect(open).toBeFocused();
        await expect(page.locator("#cash-received")).toHaveValue("10.00");
        const change = page.getByTestId("change-due");
        await expect(change).toContainText("7.00");
        await expect(change).toBeInViewport({ ratio: 1 });
        if (width <= 360) await checkActions(page);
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

for (const [profile, chromium, webkit] of [
  ["desktop", "Desktop Chrome", "Desktop Safari"],
  ["phone", "Pixel 5", "iPhone 13"],
  ["tablet", "Galaxy Tab S4", "iPad Mini"],
] as const) for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const sequence = ar ? "Arabic, English and Arabic" : "English, Arabic and English";
  test(`touch rotation on ${profile} keeps one ticket across ${sequence}`, async ({ browser, browserName, request, baseURL }) => {
    const device = devices[browserName === "webkit" ? webkit : chromium];
    const context = await browser.newContext({ ...device, baseURL, hasTouch: true, isMobile: profile !== "desktop", reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      const { stats, product } = await prepare(request, page);
      const ticket = () => page.evaluate(() => {
        for (const store of [sessionStorage, localStorage]) {
          const key = Object.keys(store).find(k => /\.counter\.(draft|accepted)$/.test(k));
          if (key) return JSON.parse(store.getItem(key)!).ticketId;
        }
      });
      const original = await ticket();
      expect(original).toBeTruthy();
      const navigation = page.getByRole("button", { name: "More", exact: true });
      const mobileMenu = await navigation.isVisible();
      if (mobileMenu) await tap(page, navigation);
      const arabic = ["العربية", "rtl"];
      const english = ["English", "ltr"];
      await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
      for (const [label, dir] of ar ? [arabic, english, arabic] : [arabic, english]) {
        await tap(page, page.getByRole("button", { name: label, exact: true }));
        await expect(page.locator("html")).toHaveAttribute("dir", dir);
        expect(await ticket()).toBe(original);
      }
      if (mobileMenu) {
        await tap(page, page.getByRole("dialog").getByRole("button", { name: ar ? "إغلاق" : "Close", exact: true }));
        await expect(page.getByRole("dialog")).toBeHidden();
      }

      const portrait = profile === "phone" ? { width: 360, height: 390 } : { width: 768, height: 1024 };
      const landscape = profile === "phone" ? { width: 568, height: 320 } : { width: 1024, height: 600 };
      await page.setViewportSize(portrait);
      await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
      const show = profile === "phone" ? "show-pay" : "show-ticket";
      const cash = page.locator("#cash-received");
      await expect(cash).toBeHidden();
      // Tap where the field first appears. A fresh measurement after the pane
      // opens can miss a layout shift between the first paint and touch-down.
      const firstTarget = await cash.evaluateHandle(field => ({
        point: new Promise<{ x: number; y: number }>(resolve => {
          const observer = new ResizeObserver(() => {
            const box = field.getBoundingClientRect();
            if (!box.width || !box.height) return;
            observer.disconnect();
            resolve({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
          });
          observer.observe(field);
        }),
      }));
      await tap(page, page.getByTestId(show));
      await expect(cash).toBeEnabled();
      await expect(cash).toBeInViewport({ ratio: 1 });
      const point = await firstTarget.evaluate(target => target.point);
      await firstTarget.dispose();
      await page.touchscreen.tap(point.x, point.y);
      await expect(cash).toBeFocused();
      const open = page.getByRole("button", { name: ar ? "فتح لوحة الأرقام" : "Open numeric keypad", exact: true });
      await tap(page, open);
      const dialog = page.getByRole("dialog", { name: ar ? "لوحة الأرقام" : "Numeric keypad" });
      await checkKeys(dialog);
      const output = dialog.locator("output");
      // WebKit can report zero maxTouchPoints even while dispatching touch input.
      const touches = await dialog.evaluateHandle(el => {
        const keys: string[] = [];
        el.addEventListener("pointerdown", event => {
          if (event instanceof PointerEvent && event.isTrusted && event.pointerType === "touch" && event.target instanceof Element) {
            keys.push(event.target.closest("button")?.getAttribute("aria-label") ?? "");
          }
        }, true);
        return keys;
      });
      const points = await dialog.evaluate(el => ["1", "0"].map(label => {
        const key = el.querySelector(`button[aria-label="${label}"]`)!;
        const box = key.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }));
      for (const { x, y } of points) await page.touchscreen.tap(x, y);
      expect(await touches.jsonValue()).toEqual(["1", "0"]);
      await touches.dispose();
      await expect(output).toHaveText("10");
      await page.setViewportSize(landscape);
      await checkKeys(dialog);
      await expect(output).toHaveText("10");
      await tap(page, dialog.locator("[data-popup-close]"));
      await expect(dialog).toBeHidden();
      await expect(cash).toHaveValue("10");
      expect(await ticket()).toBe(original);
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });

      await page.reload();
      // Check a ready till here. The early-touch cases separately probe Pay across loading.
      await expect(page.locator(".pos-canvas")).toHaveAttribute("data-scan-ready", "true");
      await expect(page.locator(".pos-canvas > [role=status]")).toHaveCount(0);
      if (profile === "phone") {
        const pay = page.getByTestId("show-pay");
        await tap(page, pay);
        await expect(pay).toHaveAttribute("aria-pressed", "true");
      }
      await expect(cash).toHaveValue("10");
      expect(await ticket()).toBe(original);
      await tap(page, open);
      await checkKeys(dialog);
      await expect(output).toHaveText("10");
      await tap(page, dialog.getByRole("button", { name: ar ? "تم" : "Done", exact: true }));
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId("change-due")).toContainText("7.00");
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
      const posted = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
      await tap(page, page.locator(".pos-action-primary"));
      expect((await (await posted).json()).data).toMatchObject({
        items: [{ productId: product.id, quantity: 1 }], total: 3,
        payments: [{ method: "cash", amount: 3, tenderedAmount: 10, changeAmount: 7 }],
      });
      await expect(page.locator("[data-receipt]")).toContainText("7.00");
      expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3, totalSales: 3 });
    } finally {
      await context.close();
    }
  });
}
