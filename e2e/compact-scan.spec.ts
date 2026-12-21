import { expect, test } from "@playwright/test";
import { prepare } from "./till";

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
