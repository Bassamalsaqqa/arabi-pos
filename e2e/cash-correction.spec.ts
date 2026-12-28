import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./till";

const cashRecords = (page: Page) => page.evaluate(() => Object.keys(localStorage)
  .filter(key => key.endsWith(".accepted") || key.includes(".cash-return.")).sort().map(key => [key, localStorage.getItem(key)]));

const handback = /Return the full amount|Return cash|Return the cash|Change to give|أعد المبلغ|أعد النقد|رجّع للزبون/i;

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";

  for (const [entry, normalized] of [[ar ? "٠٫٠٠" : "0.00", "0.00"], [ar ? "١٠٫٠٠١" : "10.001", "10.001"]]) {
    for (const correction of ["stock correction", "100% discount"]) {
      test(`${correction} clears ${entry} without offering cash · ${locale}`, async ({ request, page }) => {
        const { product, post, stats } = await prepare(request, page);
        if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
        const cash = page.locator("#cash-received");
        await cash.fill(entry);
        await expect(cash).toHaveValue(normalized);
        if (correction === "stock correction") {
          await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });
        } else {
          await page.locator(".till-head").getByRole("button", { name: ar ? "خصم" : "Discount", exact: true }).click();
          const dialog = page.getByRole("dialog");
          await dialog.locator("#discount-type").click();
          await page.getByRole("option", { name: ar ? "نسبة مئوية" : "Percentage" }).click();
          await dialog.locator("#controlled-discount-value").fill("100");
          await dialog.getByRole("button", { name: ar ? "تطبيق الخصم" : "Apply discount" }).click();
          await expect(dialog).toBeHidden();
          await expect(page.locator(".till-amounts")).not.toContainText(handback);
        }
        await page.reload();
        if (correction === "stock correction") {
          await expect(page.locator(".pos-canvas")).toContainText(ar ? "خفّض الكمية" : "Reduce the quantity");
        } else {
          await expect(page.locator(".till-amounts > div > bdi")).toHaveCount(1);
          await expect(page.locator(".till-amounts > div > bdi")).toContainText("0.00");
          await expect(page.getByTestId("change-due")).toHaveCount(0);
        }
        await page.keyboard.press("F8");
        await expect(cash).toHaveValue(normalized);
        await expect(page.locator(".pos-action-primary")).toBeDisabled();
        await expect(page.locator(".pos-canvas")).not.toContainText(handback);
        await expect(page.getByRole("alertdialog")).toHaveCount(0);
        expect(await cashRecords(page)).toEqual([]);
        await page.getByRole("button", { name: ar ? "امسح الرقم" : "Clear entry", exact: true }).click();
        if (correction === "stock correction") await expect(cash).toHaveValue("");
        else {
          await expect(cash).toHaveCount(0);
          await expect(page.locator(".till-amounts")).not.toContainText(handback);
          await expect(page.locator(".till-amounts > div > bdi")).toContainText("0.00");
        }
        await expect(page.locator(".till-lines article")).toHaveCount(1);
        expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
      });
    }
  }

  for (const legacyCash of ["0.00", ""]) {
    test(`an uncertain ${legacyCash ? "zero" : "blank"} handback needs an explicit check before clearing · ${locale}`, async ({ request, page }) => {
      const { stats } = await prepare(request, page);
      if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
      const cash = page.locator("#cash-received");
      await cash.fill("0.01");
      // Recreate the journal left by an older till using this ticket and device.
      await page.evaluate(cashText => {
        const key = Object.keys(localStorage).find(k => k.endsWith(".counter.accepted"))!;
        const ticket = JSON.parse(localStorage.getItem(key)!);
        const marker = key.replace(/\.accepted$/, ".cash-return." + ticket.commandId);
        localStorage.setItem(key, JSON.stringify({ ...ticket, cashText, cashReceived: 0 }));
        localStorage.setItem(marker, JSON.stringify([localStorage.getItem("pos.v2.device"), cashText]));
      }, legacyCash);
      const records = await cashRecords(page);
      expect(records).toHaveLength(2);
      await page.reload();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText(ar ? "لا تدفع أي مبلغ" : "Don’t pay out any cash");
      await page.reload();
      await expect(dialog).toContainText(ar ? "لا تدفع أي مبلغ" : "Don’t pay out any cash");
      await page.keyboard.press("Escape");
      await page.keyboard.press("F8");
      await expect(dialog).toBeVisible();
      await expect(page.locator("body")).not.toContainText(handback);
      await expect(page.locator(".pos-action-primary")).toBeDisabled();
      expect(await cashRecords(page)).toEqual(records);
      await dialog.getByRole("button", { name: ar ? "تأكّدت، امسح الرقم" : "I checked. Clear entry" }).click();
      await expect(dialog).toBeHidden();
      await expect(cash).toHaveValue("");
      expect(await cashRecords(page)).toEqual([]);
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
    });
  }

  test(`one cent survives a stock correction and a reload during handback · ${locale}`, async ({ request, page }) => {
    const { product, post, stats } = await prepare(request, page);
    if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
    const cash = page.locator("#cash-received");
    await cash.fill(ar ? "٠٫٠١" : "0.01");
    await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });
    await page.reload();
    const amounts = page.locator(".till-amounts");
    await expect(amounts).toContainText(ar ? "أعد المبلغ كاملًا" : "Return the full amount");
    await expect(amounts).toContainText("0.01");
    await page.reload();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("0.01");
    await expect(page.locator(".pos-action-primary")).toBeDisabled();
    await dialog.getByRole("button", { name: ar ? "أعدتُ النقد" : "Cash returned" }).click();
    await expect(cash).toHaveValue("");
    expect(await cashRecords(page)).toEqual([]);
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });
}
