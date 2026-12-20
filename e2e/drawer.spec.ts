import { expect, test, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function capture(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + name + ".png" });
}

test("Arabic shared drawer accepts an explicit zero and prints the settled count", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/cash-sessions", "ar");
  await page.getByRole("button", { name: "فتح جلسة صندوق" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#opening-float").fill("٠");
  await dialog.getByRole("button", { name: "فتح جلسة صندوق" }).click();
  const close = page.getByRole("button", { name: "إغلاق الجلسة", exact: true });
  await expect(close).toBeEnabled();
  await capture(page, "drawer-open-ar");
  await close.click();
  const finish = dialog.getByRole("button", { name: "إغلاق الجلسة", exact: true });
  await expect(finish).toBeDisabled();
  await dialog.locator("#closing-amount").fill("٠٫٠٠");
  await expect(dialog).toContainText("الدرج مطابق");
  await capture(page, "drawer-count-ar");
  await finish.click();
  await expect(dialog.locator("[data-receipt]")).toContainText("Shop Owner");
  await expect(dialog).toContainText("0.00");
  const history = await request.get(base + "/cash-sessions", { headers });
  expect((await history.json()).data).toMatchObject([{ status: "closed", closingAmount: 0, difference: 0 }]);
  await page.emulateMedia({ media: "print" });
  await expect(dialog.locator("[data-receipt]")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "طباعة الإيصال" })).toBeHidden();
  if (process.env.POS_EVIDENCE_DIR) await page.pdf({ path: process.env.POS_EVIDENCE_DIR + "/drawer-ar.pdf", format: "A4" });
});

test("blind count hides amounts, preserves a rejected count and requests an actual reason", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
  settings.cashControl.blindClose = true;
  const update = await request.patch(base + "/store/settings", { headers, data: { settings } });
  expect(update.ok(), await update.text()).toBeTruthy();
  const opened = await request.post(base + "/cash-sessions", { headers: { ...headers, "Idempotency-Key": "blind" }, data: { openingFloat: 153.75 } });
  expect(opened.ok(), await opened.text()).toBeTruthy();
  expect((await opened.json()).data.openingFloat).toBeNull();
  await visit(page, session.token, "/cash-sessions", "en");
  const main = page.getByRole("main");
  await expect(main).toContainText("expected balance appears after closing");
  await expect(main).not.toContainText("153.75");
  await main.getByRole("button", { name: "Close session" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).not.toContainText("153.75");
  await dialog.locator("#closing-amount").fill("140");
  await dialog.getByRole("button", { name: "Close session" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a reason");
  await expect(dialog.locator("#closing-amount")).toHaveValue("140");
  await dialog.locator("#variance-reason").fill("Counted twice and notified manager");
  await dialog.getByRole("button", { name: "Close session" }).click();
  await expect(dialog.locator("[data-receipt]")).toContainText("153.75");
  await expect(dialog.locator("[data-receipt]")).toContainText("13.75");
  await capture(page, "drawer-blind-en");
});
