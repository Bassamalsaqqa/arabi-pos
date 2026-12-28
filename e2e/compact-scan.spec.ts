import { expect, test, type Locator } from "@playwright/test";
import { ensureReadableThemeText, themeContrastRatio } from "../src/utils/theme";
import { prepare } from "./till";

for (const locale of ["ar", "en"] as const) {
  test(`Enlarged ${locale} product search leaves space for the code, clear and view controls`, async ({ page, request }) => {
    const { product } = await prepare(request, page);
    if (locale === "ar") await page.getByRole("button", { name: "العربية", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
    const search = page.locator(".till-products [data-barcode]");
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 390 });
      await page.keyboard.press("F2");
      await expect(search).toBeFocused();
      await search.fill(product.barcode);
      expect(await search.evaluate(el => {
        const style = getComputedStyle(el);
        return el.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      })).toBeGreaterThanOrEqual(120);
      const buttons = page.locator(".till-search button");
      await expect(buttons).toHaveCount(5);
      for (const button of await buttons.all()) {
        await expect(button).toBeInViewport({ ratio: 1 });
        expect(await button.evaluate(el => {
          const box = el.getBoundingClientRect();
          return box.width >= 44 && box.height >= 44 && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        })).toBe(true);
      }
      await expect(page.locator(".till-grid button").first()).toBeInViewport();
      await page.getByRole("button", { name: locale === "ar" ? "مسح البحث" : "Clear search" }).click();
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("");
      await expect(page.getByTestId("show-pay")).toBeInViewport({ ratio: 1 });
    }
  });
}

async function expectFilledFocus(button: Locator) {
  await expect(button).toBeFocused();
  const ring = await button.evaluate(el => {
    const style = getComputedStyle(el);
    return {
      visible: el.matches(":focus-visible") && style.outlineStyle === "solid",
      width: parseFloat(style.outlineWidth), offset: parseFloat(style.outlineOffset),
      contrasts: style.outlineColor === style.color && style.outlineColor !== style.backgroundColor,
    };
  });
  expect(ring.visible && ring.contrasts).toBe(true);
  expect(ring.width).toBeGreaterThanOrEqual(2);
  expect(ring.offset).toBeLessThan(-ring.width);
}

test("Tab marks checkout and correction even when the focus color matches the primary fill", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  const cash = page.locator("#cash-received");
  for (const primary of ["158 64% 32%", "243 75% 55%"]) {
    const foreground = ensureReadableThemeText(primary, "0 0% 100%");
    expect(themeContrastRatio(primary, foreground)).toBeGreaterThanOrEqual(4.5);
    await page.evaluate(({ primary, foreground }) => {
      const root = document.documentElement.style;
      root.setProperty("--primary", primary);
      root.setProperty("--primary-foreground", foreground);
      root.setProperty("--ring", primary);
    }, { primary, foreground });
    await cash.fill("10");
    await page.locator(".cash-chip").last().press("Tab");
    await expectFilledFocus(page.locator(".pos-action-primary"));
    await cash.fill("");
    await page.getByRole("button", { name: "No cash taken" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expectFilledFocus(dialog.getByRole("button", { name: "Confirm no cash" }));
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

test("Arabic phone Pay keeps cash and controls usable after a wrong-field scan", async ({ page, request }) => {
  const { product, stats } = await prepare(request, page);
  await page.getByRole("button", { name: "العربية", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.setViewportSize({ width: 320, height: 568 });
  // Larger text puts this phone in the separate Pay layout.
  await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
  const pay = page.getByTestId("show-pay");
  const cash = page.locator("#cash-received");
  const keypad = page.getByRole("button", { name: "فتح لوحة الأرقام" });
  const confirm = page.getByRole("button", { name: "إتمام البيع" });
  const identity = page.getByTestId("counter-identity");
  const warning = page.getByText("استخدم حقل البحث لمسح الرمز. لم تُسجّل دفعة.", { exact: true });
  let sales = 0;
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/v1/orders") sales++;
  });

  await expect(pay).toBeInViewport({ ratio: 1 });
  await pay.click();
  await expect(pay).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("ticket-lines")).toBeHidden();
  await cash.fill("١٠٫٠٠");
  await expect(confirm).toBeEnabled();
  await cash.selectText();
  await page.keyboard.type(product.barcode);
  await page.keyboard.press("Enter");

  await expect(warning).toBeVisible();
  await expect(cash).toHaveValue("10.00");
  await expect(cash).toBeFocused();
  await expect(page.getByTestId("change-due")).toContainText("7.00");
  await expect(confirm).toBeEnabled();
  await expect(identity).toContainText("رام الله");
  await expect(identity).toContainText("Shop Owner");
  // Measure before another interaction could scroll a covered control into view.
  for (const part of [warning, identity, pay, cash, keypad, confirm]) {
    await expect(part).toBeInViewport({ ratio: 1 });
    expect(await part.evaluate(el => {
      const box = el.getBoundingClientRect();
      return [0.1, 0.5, 0.9].every(y =>
        el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height * y)));
    }), part.toString()).toBe(true);
  }
  for (const area of ["main", ".till-ticket", ".till-payment"]) {
    expect(await page.locator(area).evaluate(el =>
      Math.max(el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth)), area).toBeLessThanOrEqual(1);
  }

  if (process.env.POS_EVIDENCE_DIR) {
    await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/pay-scan-ar.png", animations: "disabled" });
  }
  await page.keyboard.press("F2");
  const search = page.locator(".till-products [data-barcode]");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  expect(await warning.isVisible()).toBe(false);
  await pay.click();
  await expect(cash).toBeVisible();
  expect(await warning.isVisible()).toBe(false);
  await expect(cash).toHaveValue("10.00");
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  expect(sales).toBe(0);
});
