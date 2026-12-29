import { expect, test, type Locator, type Page } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { capture, platform } from "./platform";
import { pos } from "./shop";

const sizes = [
  { width: 360, height: 740, hasTouch: true, font: 125, delay: 250 },
  { width: 768, height: 1024, hasTouch: true, font: 100, delay: 0 },
  { width: 800, height: 600, hasTouch: true, font: 125, delay: 0 },
  { width: 1366, height: 768, hasTouch: false, font: 100, delay: 0 },
];

async function tabTo(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).toBeEnabled();
  for (let i = 0; i < 60; i++) {
    if (await control.evaluate(node => node === document.activeElement)) return;
    await control.page().keyboard.press("Tab");
  }
  await expect(control).toBeFocused();
}

async function target(control: Locator) {
  await expect(control).toBeVisible();
  const rect = await control.boundingBox();
  expect(rect!.height, String(control)).toBeGreaterThanOrEqual(44);
  expect(rect!.width, String(control)).toBeGreaterThanOrEqual(44);
}

for (const { width, height, hasTouch, font, delay } of sizes) {
  const viewport = { width, height };
  test.describe(`${width}×${height} ${hasTouch ? "touch" : "keyboard"} ${font}%`, () => {
    test.use({ viewport, hasTouch });

    async function prepare(page: Page, locale?: "ar" | "en") {
      await page.addInitScript(({ locale, font }) => {
        if (locale) localStorage.setItem("pos.locale", locale);
        document.addEventListener("DOMContentLoaded", () => {
          document.documentElement.style.fontSize = font + "%";
        });
      }, { locale, font });
      if (delay) await page.route("**/api/v1/**", async route => {
        await new Promise(resolve => setTimeout(resolve, delay));
        await route.continue();
      });
    }

    async function activate(control: Locator) {
      if (hasTouch) {
        await target(control);
        await control.tap();
      } else {
        await tabTo(control);
        await control.page().keyboard.press("Enter");
      }
    }

    async function enter(control: Locator, value: string) {
      if (hasTouch) await control.tap();
      else await tabTo(control);
      await expect(control).toBeFocused();
      await control.page().keyboard.insertText(value);
      await expect(control).toHaveValue(value);
    }

    for (const locale of ["ar", "en"] as const) {
      test(locale + " practice setup, private invitation, first sale, trial list and blank start", async ({ page, request, browser }) => {
        test.setTimeout(90_000);
        const ar = locale === "ar";
        const badge = ar ? "تجربة فقط" : "Practice only";
        const label = `practice-${locale}-${width}`;
        const name = ar ? "تجربة متجر الزيتون" : "Olive Market Practice";
        const email = crypto.randomUUID() + "@example.test";
        const password = crypto.randomUUID();
        const show = async (view: Page, stage: string) => {
          await expect(view.locator("html")).toHaveAttribute("lang", locale);
          await expect(view.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await capture(view, label + "-" + stage);
        };

        await prepare(page, locale);
        const api = await platform(page, request, "/tenants?new=1", locale);
        await expect(page.locator("#startEmpty")).toBeChecked();
        await expect(page.locator("#preset")).toHaveCount(0);
        if (hasTouch) await activate(page.locator("label").filter({ has: page.locator("#startPractice") }));
        else {
          await tabTo(page.locator("#startEmpty"));
          await page.keyboard.press("ArrowDown");
        }
        await expect(page.locator("#startPractice")).toBeChecked();
        const preset = page.locator("#preset");
        await expect(preset).toHaveValue("");
        const grocery = page.getByRole("button", { name: ar ? "بقالة · 5 منتجات" : "Grocery · 5 products" });
        await activate(grocery);
        await expect(grocery).toHaveAttribute("aria-pressed", "true");
        await expect(preset).toHaveValue("market");
        await show(page, "sample-choice");
        await enter(page.locator("#companyName"), name);
        await enter(page.locator("#ownerName"), ar ? "مالك تجريبي" : "Sample owner");
        await enter(page.locator("#ownerEmail"), email);
        await enter(page.locator("#ownerPassword"), password);
        await expect(page.getByTestId("setup-options")).not.toHaveAttribute("open");
        await expect(page.getByTestId("setup-login")).not.toHaveAttribute("open");
        const summary = page.getByTestId("setup-summary");
        await expect(summary.getByTestId("practice-badge")).toHaveText(badge);
        for (const text of [name, "0.00", /ILS|شيكل/, /5 products|5 منتجات/, "250", /Hebron time|بتوقيت الخليل/,
          /Publishing off for practice|النشر متوقّف للتجربة/, /No payment due now|لا توجد دفعة مستحقة الآن/]) {
          await expect(summary).toContainText(text);
        }
        await summary.scrollIntoViewIfNeeded();
        await show(page, "setup");
        if (width === 360) expect(await accessibilityFailures(page)).toEqual([]);
        const creation = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/admin/tenants"));
        await activate(page.getByTestId("create-company"));
        const tenant = (await (await creation).json()).data.tenant;
        const subscription = await api.get("/tenants/" + tenant.id + "/subscription");
        const deadline = page.getByTestId("trial-deadline");
        await expect(deadline).toContainText(/Hebron time|بتوقيت الخليل/);
        await expect(page.getByTestId("practice-badge")).toHaveText(badge);
        await expect(page.getByRole("main")).toContainText(name);
        const href = await page.getByTestId("owner-link").getAttribute("href");
        const link = new URL(href!, pos);
        const code = link.searchParams.get("setup")!;
        expect(code).toBe(tenant.companyCode);
        expect(href).toBe("/login?setup=" + code + "&owner=1");
        // Keep even the synthetic invitation out of the system clipboard.
        const clipboard = await page.evaluateHandle(() => {
          const buffer = { text: "" };
          Object.defineProperty(navigator, "clipboard", { value: {
            writeText: async (text: string) => { buffer.text = text; },
          } });
          return buffer;
        });
        await activate(page.getByTestId("copy-invite"));
        const copied = await clipboard.evaluate(buffer => buffer.text);
        expect(copied).toContain(link.href);
        expect(copied).toContain(await deadline.textContent());
        expect(copied).toContain(badge);
        expect(copied).toMatch(/password separately|كلمة المرور بشكل منفصل/);
        expect(copied.includes(email) || copied.includes(password)).toBe(false);
        await show(page, "handoff");

        const owner = await browser.newPage({ baseURL: pos, viewport, hasTouch });
        try {
          const firstEnglishVisit = !ar && width === 768;
          await prepare(owner, firstEnglishVisit ? undefined : locale);
          await owner.goto(link.href);
          if (firstEnglishVisit) {
            await expect(owner.locator("html")).toHaveAttribute("lang", "ar");
            expect(await owner.evaluate(() => localStorage.getItem("pos.locale"))).toBeNull();
            await activate(owner.getByRole("button", { name: "English", exact: true }));
            await expect(owner.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
            await expect(owner.locator("html")).toHaveAttribute("dir", "ltr");
            expect(copied).toMatch(/Arabic.*tap English/);
          }
          await expect(owner.locator("#companyCode")).toHaveValue(code);
          await expect(owner.locator("#username")).toHaveValue("owner");
          await expect(owner.locator("#password")).toBeEmpty();
          // Count browser input events only. Text is inserted as a block and no keys or values are logged.
          const meter = await owner.evaluateHandle(() => {
            const reading = { taps: 0, keys: 0, start: performance.now() };
            document.addEventListener("pointerdown", e => { if (e.pointerType === "touch") reading.taps++; }, true);
            document.addEventListener("keydown", () => { reading.keys++; }, true);
            return () => ({ taps: reading.taps, keys: reading.keys, ms: Math.round(performance.now() - reading.start) });
          });
          await enter(owner.locator("#password"), password);
          await activate(owner.locator("button[type=submit]"));
          await expect(owner).toHaveURL(/\/pos$/);
          const drawer = owner.getByRole("dialog");
          await enter(drawer.locator("#opening-float"), "0");
          await activate(drawer.getByRole("button", { name: /^(Open cash session|فتح جلسة صندوق)$/ }));
          const water = owner.locator(".till-products").getByRole("button", { name: /^(Bottled water|مياه معبأة)/ }).first();
          await expect(water).toBeEnabled();
          const ready = await meter.evaluate(read => read());
          await activate(water);
          const ticket = owner.getByTestId("show-ticket");
          const pay = owner.getByTestId("show-pay");
          if (await pay.isVisible()) await activate(pay);
          else if (await ticket.isVisible()) await activate(ticket);
          await activate(owner.getByRole("button", { name: /بالضبط|Exact amount/ }));
          await expect(owner.getByTestId("change-due")).toContainText("0.00");
          await activate(owner.locator(".pos-action-primary"));
          const receipt = owner.locator("[data-receipt]");
          await expect(receipt).toBeVisible();
          const end = await meter.evaluate(read => read());
          const sale = { ms: end.ms - ready.ms, taps: end.taps - ready.taps, keys: end.keys - ready.keys };
          console.info("first-sale", JSON.stringify({ label, addedApiDelayMs: delay, passwordToReceipt: end, productReadyToReceipt: sale }));
          if (hasTouch) expect(end.taps).toBeGreaterThan(0);
          else expect(end.keys).toBeGreaterThan(0);
          await expect(receipt).toContainText(badge);
          await expect(receipt).toContainText("4.00");
          await expect(receipt).toContainText(name);
          await show(owner, "receipt");
          if (hasTouch) await owner.getByRole("dialog").locator("[data-popup-close]").tap();
          else await owner.keyboard.press("Escape");
          await expect(receipt).toBeHidden();
          const stamp = owner.getByTestId("practice-badge").filter({ visible: true });
          await expect(stamp).toHaveText(badge);
          await expect(stamp).toBeInViewport({ ratio: 1 });
          await show(owner, "badge");
          if (!hasTouch) {
            // Separate second sale. The first measurement still includes tabbing to the product.
            const start = await meter.evaluate(read => read());
            await owner.keyboard.press("F2");
            await expect(owner.locator(".till-products [data-barcode]")).toBeFocused();
            await owner.keyboard.type("6281007030011");
            await owner.keyboard.press("Enter");
            await expect(owner.locator(".till-lines article")).toHaveText([/Bottled water|مياه معبأة/]);
            await tabTo(owner.locator("#cash-received"));
            await owner.keyboard.press("4");
            await expect(owner.getByTestId("change-due")).toContainText("0.00");
            await owner.keyboard.press("F8");
            await expect(receipt).toBeVisible();
            const finish = await meter.evaluate(read => read());
            console.info("shortcut-sale", JSON.stringify({ label, keys: finish.keys - start.keys, ms: finish.ms - start.ms }));
            await expect(receipt).toContainText("R-000002");
            await expect(receipt).toContainText(badge);
            await expect(receipt).toContainText("4.00");
          }
        } finally { await owner.context().close(); }

        await page.goto("/admin/tenants");
        await enter(page.getByRole("main").getByRole("searchbox"), code);
        const status = page.locator("select").filter({ has: page.locator('option[value="suspended"]') });
        if (hasTouch) await status.selectOption("trial");
        else {
          await tabTo(status);
          await page.keyboard.press("ArrowDown");
          await page.keyboard.press("ArrowDown");
        }
        await expect(status).toHaveValue("trial");
        const row = page.getByTestId("company-results").getByRole("link").filter({ hasText: code });
        await expect(row).toContainText(name);
        await expect(row.getByTestId("practice-badge")).toHaveText(badge);
        await expect(row).toContainText(ar ? "البيع متاح" : "Can sell");
        const end = row.locator("time");
        await expect(end).toHaveAttribute("datetime", subscription.access.endsAt);
        expect(copied).toContain(await end.textContent());
        await row.scrollIntoViewIfNeeded();
        await show(page, "list");
        await activate(row);
        await activate(page.getByTestId("start-real-shop"));
        await expect(page.locator("#practiceReviewed")).not.toBeChecked();
        await expect(page.locator("#startPractice, #preset")).toHaveCount(0);
        for (const field of ["companyCode", "ownerEmail", "ownerPassword", "startAs", "startPlan"]) {
          await expect(page.locator("#" + field)).toHaveValue("");
        }
        await expect(summary).toContainText(/No products or stock|بدون منتجات أو مخزون/);
        await expect(page.getByTestId("create-company")).toBeDisabled();
        await page.locator("#practiceReviewed").scrollIntoViewIfNeeded();
        await show(page, "clean-start");
        if (width === 360) expect(await accessibilityFailures(page)).toEqual([]);
      });
    }
  });
}
