import { expect, test, type Page } from "@playwright/test";
import { base, visit } from "./shop";
import { prepare } from "./till";

const cashRecords = (page: Page) => page.evaluate(() => Object.keys(localStorage)
  .filter(key => key.endsWith(".accepted") || key.includes(".cash-return.")).sort().map(key => [key, localStorage.getItem(key)]));

const handback = /Return the full amount|Return cash|Return the cash|Change to give|أعد المبلغ|أعد النقد|رجّع للزبون/i;

async function failNextWrite(page: Page, suffix: ".accepted" | ".draft") {
  await page.evaluate(suffix => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.endsWith(suffix)) {
        Storage.prototype.setItem = save;
        throw new DOMException("Full", "QuotaExceededError");
      }
      save.call(this, key, value);
    };
  }, suffix);
}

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
        await page.getByRole("button", { name: ar ? "ما استلمت نقد" : "No cash taken", exact: true }).click();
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

  for (const correction of ["price changed", "cash disabled"]) {
    test(`uncertain cash survives closure and a failed decision · ${correction} · ${locale}`, async ({ request, page, context }) => {
      const { session, product, headers, stats } = await prepare(request, page);
      if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
      const cash = page.locator("#cash-received");
      await cash.fill(ar ? "١٠٫٠٠" : "10.00");
      await expect(page.getByTestId("change-due")).toContainText("7.00");
      for (const [entry, expected] of [["0", "0"], ["٠٫٠٠", "0.00"], [".", "."], ["", ""], [ar ? "۱۰٫۰۰۹" : "10.009", "10.009"]]) {
        await cash.fill(entry);
        await expect(cash).toHaveValue(expected);
        await expect(page.locator(".pos-action-primary")).toBeDisabled();
        await expect(page.locator(".pos-canvas")).not.toContainText(handback);
        const records = await cashRecords(page);
        expect(records).toHaveLength(1);
        expect(JSON.parse(records[0][1]!)).toMatchObject({ cashText: expected, priorCashText: "10.00" });
      }
      const before = await cashRecords(page);
      await page.close();
      if (correction === "price changed") {
        const response = await request.patch(base + "/products/" + product.id, { headers, data: { price: 4 } });
        expect(response.ok(), await response.text()).toBeTruthy();
      } else {
        const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
        settings.payments.cashEnabled = false;
        expect((await request.patch(base + "/store/settings", { headers, data: { settings } })).ok()).toBeTruthy();
      }
      const reopened = await context.newPage();
      await visit(reopened, session.token, "/pos", locale);
      const none = reopened.getByRole("button", { name: ar ? "ما استلمت نقد" : "No cash taken" });
      const correct = reopened.getByRole("button", { name: ar ? "صحّح المبلغ" : "Correct amount" });
      await expect(reopened.locator("#cash-received")).toHaveValue("10.009");
      await expect(reopened.locator("#cash-received")).toBeDisabled();
      await expect(correct).toBeEnabled();
      await reopened.keyboard.press("F8");
      await expect(reopened.locator(".pos-canvas")).not.toContainText(handback);
      expect(await cashRecords(reopened)).toEqual(before);
      if (process.env.POS_EVIDENCE_DIR) await reopened.screenshot({
        path: process.env.POS_EVIDENCE_DIR + `/uncertain-cash-${locale}-${correction.replace(" ", "-")}.png`,
      });
      const dialog = reopened.getByRole("alertdialog");
      const retry = dialog.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again" });
      await none.click();
      await expect(dialog).toContainText("10.00");
      await expect(dialog.getByRole("button", { name: ar ? "إلغاء" : "Cancel" })).toBeFocused();
      await reopened.keyboard.press("Escape");
      await expect(none).toBeFocused();
      expect(await cashRecords(reopened)).toEqual(before);
      await none.click();
      await failNextWrite(reopened, ".draft");
      await dialog.getByRole("button", { name: ar ? "أكّد عدم استلام نقد" : "Confirm no cash" }).click();
      if (correction === "price changed") {
        await expect(reopened.getByRole("alertdialog")).toContainText(ar ? "ما استلمت نقد" : "No cash taken");
        await expect(reopened.locator(".pos-canvas")).toContainText(ar ? "تعذّر حفظ الفاتورة" : "Couldn’t save the ticket");
        expect(await cashRecords(reopened)).toEqual(before);
        await retry.click();
        await expect(reopened.getByRole("button", { name: ar ? "اعتماد الأسعار الحالية" : "Accept current prices" })).toBeEnabled();
      } else {
        // A reload after an interrupted decision must restore the last durable evidence.
        await expect(retry).toBeEnabled();
        expect(await cashRecords(reopened)).toEqual(before);
        await reopened.reload();
        await correct.click();
        const confirm = dialog.getByRole("button", { name: ar ? "أكّد المبلغ" : "Confirm amount" });
        await expect(dialog).toContainText("10.00");
        const amount = dialog.locator("#corrected-cash");
        await expect(amount).toHaveValue("");
        const trigger = dialog.getByRole("button", { name: ar ? "فتح لوحة الأرقام" : "Open numeric keypad" });
        await trigger.click();
        const keypad = reopened.getByRole("dialog", { name: ar ? "لوحة الأرقام" : "Numeric keypad" });
        await keypad.getByRole("button", { name: "0", exact: true }).click();
        await reopened.keyboard.press("Escape");
        await expect(keypad).toBeHidden();
        await expect(trigger).toBeFocused();
        await expect(amount).toHaveValue("0");
        await expect(amount).toHaveAccessibleDescription(ar ? /ما استلمت نقد/ : /No cash taken/);
        await expect(confirm).toBeDisabled();
        expect(await cashRecords(reopened)).toEqual(before);
        await amount.fill("10.009");
        await expect(confirm).toBeDisabled();
        await amount.fill(ar ? "١٠٫٠٠" : "10.00");
        await reopened.keyboard.press("F8");
        await expect(reopened.locator("body")).not.toContainText(handback);
        expect(await cashRecords(reopened)).toEqual(before);
        await failNextWrite(reopened, ".accepted");
        await confirm.click();
        await expect(dialog.locator("#corrected-cash")).toHaveValue("10.00");
        await expect(reopened.locator("body")).not.toContainText(handback);
        expect(await cashRecords(reopened)).toEqual(before);
        await retry.click();
        await expect(reopened.locator(".till-amounts")).toContainText(ar ? "أعد المبلغ كاملًا" : "Return the full amount");
        await expect(reopened.locator(".till-amounts")).toContainText("10.00");
        await reopened.reload();
        await expect(dialog).toContainText("10.00");
        await dialog.getByRole("button", { name: ar ? "أعدتُ النقد" : "Cash returned" }).click();
        await expect(dialog).toBeHidden();
      }
      expect(await cashRecords(reopened)).toEqual([]);
      await expect(reopened.locator(".till-lines article")).toHaveCount(1);
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
      await reopened.close();
    });
  }

  test(`first confirmed cash survives a failed save during stock correction · ${locale}`, async ({ request, page }) => {
    const { product, post, stats } = await prepare(request, page);
    if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
    await page.locator("#cash-received").fill(ar ? "١٠٫٠٠٩" : "10.009");
    await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });
    await page.reload();
    await page.getByRole("button", { name: ar ? "صحّح المبلغ" : "Correct amount" }).click();
    const dialog = page.getByRole("alertdialog");
    const amount = dialog.locator("#corrected-cash");
    await amount.fill(ar ? "۱۰٫۰۰" : "10.00");
    await page.evaluate(() => {
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key.endsWith(".accepted")) {
          Storage.prototype.getItem = read;
          throw new DOMException("Blocked", "SecurityError");
        }
        return read.call(this, key);
      };
    });
    await dialog.getByRole("button", { name: ar ? "أكّد المبلغ" : "Confirm amount" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("F8");
    await expect(dialog.getByRole("alert")).toContainText(ar ? "تعذّر حفظ الفاتورة" : "Couldn’t save the ticket");
    await expect(amount).toHaveValue("10.00");
    await expect(amount).not.toBeEditable();
    await expect(page.locator(".pos-action-primary, .pos-action-secondary")).toHaveCount(4);
    await expect(page.locator(":is(.pos-action-primary,.pos-action-secondary):enabled")).toHaveCount(0);
    await expect(page.locator(".till-lines article button:enabled")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(handback);
    expect(await cashRecords(page)).toEqual([]);
    const retry = dialog.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again" });
    await failNextWrite(page, ".accepted");
    await retry.click();
    await expect(amount).toHaveValue("10.00");
    expect(await cashRecords(page)).toEqual([]);
    await page.evaluate(() => {
      const remove = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (key) {
        if (this === sessionStorage && key.endsWith(".draft")) {
          Storage.prototype.removeItem = remove;
          throw new DOMException("Blocked", "SecurityError");
        }
        remove.call(this, key);
      };
    });
    await retry.click();
    await expect(page.locator(".till-amounts")).toContainText(ar ? "أعد المبلغ كاملًا" : "Return the full amount");
    await expect(page.locator(".till-amounts")).toContainText("10.00");
    await page.reload();
    await expect(dialog).toContainText("10.00");
    await failNextWrite(page, ".draft");
    await dialog.getByRole("button", { name: ar ? "أعدتُ النقد" : "Cash returned" }).click();
    await expect(dialog.getByRole("alert")).toContainText(ar ? "خلّي الصفحة مفتوحة" : "Keep this tab open");
    await expect(dialog.getByRole("button", { name: ar ? "النقد لسه معي" : "I still have the cash" })).toBeDisabled();
    await expect(page.locator(".till-amounts")).not.toContainText(handback);
    await dialog.getByRole("button", { name: ar ? "أعدتُ النقد" : "Cash returned" }).click();
    await expect(dialog).toBeHidden();
    expect(await cashRecords(page)).toEqual([]);
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });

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
      await dialog.getByRole("button", { name: ar ? "ما استلمت نقد" : "No cash taken" }).click();
      await expect(dialog).toBeHidden();
      await expect(cash).toHaveValue("");
      expect(await cashRecords(page)).toEqual([]);
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
    });
  }

  test(`a peer waits for the visible handback to end even with storage events delayed · ${locale}`, async ({ request, page, context }) => {
    const { session, product, post, stats } = await prepare(request, page);
    if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
    await page.locator("#cash-received").fill("10.00");
    await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });
    // Cover mixed availability in English and two tabs without Web Locks in Arabic.
    if (ar) await page.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
    await page.reload();
    const instruction = ar ? "أعد المبلغ كاملًا" : "Return the full amount";
    await expect(page.locator(".till-amounts")).toContainText(instruction);
    const original = await cashRecords(page);
    const peer = await context.newPage();
    await peer.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
    await visit(peer, session.token, "/pos", locale);
    const dialog = peer.getByRole("alertdialog");
    await expect(dialog).toContainText("10.00");
    await page.evaluate(() => {
      const queued: StorageEvent[] = [];
      const delay = (event: StorageEvent) => {
        if (!event.key?.includes(".cash-return.")) return;
        queued.push(event);
        event.stopImmediatePropagation();
      };
      window.addEventListener("storage", delay, true);
      window.addEventListener("test:resume-handback", () => {
        window.removeEventListener("storage", delay, true);
        for (const event of queued) window.dispatchEvent(event);
      }, { once: true });
    });
    const held = dialog.getByRole("button", { name: ar ? "النقد لسه معي" : "I still have the cash" });
    const returned = dialog.getByRole("button", { name: ar ? "أعدتُ النقد" : "Cash returned" });
    await expect(dialog).toContainText(ar ? "أكمل الدفع في التبويب الآخر" : "Finish payment in the other tab");
    await expect(held).toBeDisabled();
    await expect(returned).toBeDisabled();
    await held.evaluate((button: HTMLButtonElement) => button.click());
    await returned.evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.locator(".till-amounts")).toContainText(instruction);
    await expect(peer.locator(".till-amounts")).not.toContainText(instruction);
    expect(await cashRecords(peer)).toEqual(original);
    if (ar) await page.close();
    else await page.getByRole("button", { name: "Return cash and clear the amount" }).click();
    await expect(held).toBeEnabled();
    await expect(peer.locator(".till-amounts")).not.toContainText(instruction);
    await held.click();
    await expect(peer.locator(".till-amounts")).toContainText(instruction);
    const replacement = await cashRecords(peer);
    expect(replacement).toHaveLength(2);
    expect(replacement).not.toEqual(original);
    if (!ar) {
      await expect(page.locator(".till-amounts")).not.toContainText(instruction);
      await page.evaluate(() => window.dispatchEvent(new Event("test:resume-handback")));
      await expect(page.getByRole("alertdialog")).toContainText("10.00");
      await expect(page.getByRole("button", { name: "Cash returned" })).toBeDisabled();
      await expect(page.locator(".till-amounts")).not.toContainText(instruction);
    }
    await expect(peer.locator(".till-amounts")).toContainText(instruction);
    await peer.reload();
    await expect(dialog).toContainText("10.00");
    expect(await cashRecords(peer)).toEqual(replacement);
    await returned.click();
    await expect(peer.locator("#cash-received")).toHaveValue("");
    if (!ar) await expect(page.locator(".till-amounts")).not.toContainText(instruction);
    expect(await cashRecords(peer)).toEqual([]);
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
    await peer.close();
  });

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
