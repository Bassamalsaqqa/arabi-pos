import { expect, test, type Locator } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, bearer, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("receipt, supplier payment and credit stay together · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { headers, session } = await shop(request, "blank");
    const response = await request.post(base + "/products", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { name: "Coffee", nameAr: "قهوة", price: 9, cost: 3, unit: "piece", barcode: "001204", trackStock: true, stockQty: 0 } });
    expect(response.ok(), await response.text()).toBeTruthy();
    await visit(page, session.token, "/purchase-orders", locale);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const main = page.getByRole("main");
    const check = async (label: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      expect(await accessibilityFailures(page)).toEqual([]);
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + label + "-" + locale + ".png" });
    };
    await button(ar ? "طلب شراء جديد" : "New purchase").click({ timeout: 5000 });
    await button(ar ? "إضافة مورد" : "Add supplier").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(ar ? "الاسم" : "Name").fill("Nablus");
    await dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await main.getByRole("searchbox").fill("001204");
    await main.getByRole("button", { name: ar ? /قهوة/ : /Coffee/ }).first().click();
    const quantity = main.getByRole("textbox", { name: ar ? /الكمية.*قهوة/ : /Qty.*Coffee/ });
    await quantity.fill("0.5");
    const save = button(ar ? "حفظ المسودة" : "Save draft");
    await expect(save).toBeDisabled();
    await quantity.fill("١٠");
    await main.getByRole("textbox", { name: ar ? /تكلفة الوحدة.*قهوة/ : /Unit cost.*Coffee/ }).fill("٤٫٠٠");
    await check("purchase-draft");
    await save.click();
    await button(ar ? "تحديد كطلب مُرسل" : "Mark as sent").click();
    await button(ar ? "استلام شحنة" : "Receive delivery").click();
    const accepted = main.getByRole("textbox", { name: ar ? /المقبول.*قهوة/ : /Accepted.*Coffee/ });
    await accepted.fill("11");
    const receipt = button(ar ? "تأكيد الاستلام" : "Confirm delivery");
    await expect(receipt).toBeDisabled();
    await accepted.fill("10");
    await main.getByRole("checkbox", { name: ar ? "تسجيل فاتورة المورد" : "Record supplier bill" }).check();
    await main.getByLabel(ar ? "رقم الفاتورة" : "Invoice number").fill("NB-01");
    await expect(main).toContainText("40.00");
    await check("purchase-receive");
    let dropped = false;
    await page.route("**/purchase-orders/*/receipts", async route => {
      if (dropped) return route.continue();
      const result = await route.fetch();
      expect(result.status()).toBe(201);
      dropped = true;
      await route.abort("failed");
    });
    const interrupted = page.waitForEvent("requestfailed", req => req.method() === "POST" && req.url().endsWith("/receipts"));
    await receipt.click();
    await interrupted;
    expect(dropped).toBe(true);
    await expect(main.getByRole("alert")).toBeVisible();
    await receipt.click();
    const pay = button(ar ? "تسديد دفعة" : "Record payment");
    await pay.click();
    await dialog.getByRole("button", { name: ar ? "حوالة" : "Transfer" }).click();
    await dialog.locator("#bill-payment").fill("15.00");
    await dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm" }).click();
    await expect(dialog).toBeHidden();
    await expect(main).toContainText("25.00");
    await button(ar ? "إرجاع للمورد" : "Return to supplier").click();
    await main.getByRole("textbox", { name: ar ? /كمية الإرجاع.*قهوة/ : /Return quantity.*Coffee/ }).fill("٢");
    await main.getByLabel(ar ? "سبب الإرجاع" : "Reason for return").fill("Quality");
    await expect(main).toContainText("8.00");
    await expect(main).toContainText("17.00");
    await check("purchase-return");
    await button(ar ? "تأكيد الإرجاع" : "Confirm return").click();
    await expect(main).toContainText("Quality");
    const ready = page.waitForResponse(r => r.request().method() === "GET" && r.url().includes("/purchase-orders/"));
    await page.reload();
    expect((await ready).ok()).toBeTruthy();
    await expect(main).toContainText("17.00");
    await check("purchase-history");
    const result = await request.get(base + "/products/find-by-code?code=001204", { headers });
    expect((await result.json()).data.stockQty).toBe(8);
    const bills = await request.get(base + "/supplier-bills", { headers });
    expect((await bills.json()).data).toMatchObject([{ totalAmount: 40, paidAmount: 15, creditedAmount: 8, remainingAmount: 17 }]);
  });
}

for (const locale of ["ar", "en"] as const) {
  test("review a changed bill credit before returning stock · " + locale, async ({ request, page }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { headers, session, login } = await shop(request, "blank");
    const peer = bearer((await login()).token);
    const post = async (path: string, data: object, auth = headers) => {
      const response = await request.post(base + path, { data, headers: { ...auth, "Idempotency-Key": crypto.randomUUID() } });
      expect(response.ok()).toBe(true);
      return (await response.json()).data;
    };
    const supplier = await post("/suppliers", { name: "Nablus" });
    const product = await post("/products", { name: "Coffee", unit: "piece", price: 8, trackStock: true, stockQty: 0 });
    const order = await post("/purchase-orders", { supplierId: supplier.id, items: [{ productId: product.id, quantity: 10, unitCost: 4 }] });
    const path = "/purchase-orders/" + order.id;
    await post(path + "/send", {});
    const received = await post(path + "/receipts", { createBill: true, supplierInvoiceNumber: "SPLIT", items: [{
      itemId: order.items[0].id, acceptedQuantity: 10, unitCost: 4, backorderedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0,
    }] });
    await visit(page, session.token, "/purchase-orders?purchase=" + order.id, locale);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: ar ? "إرجاع للمورد" : "Return to supplier" }).click();
    const quantity = main.getByRole("textbox", { name: ar ? /كمية الإرجاع/ : /Return quantity/ });
    const reason = main.getByLabel(ar ? "سبب الإرجاع" : "Reason for return");
    const confirm = main.getByRole("button", { name: ar ? "تأكيد الإرجاع" : "Confirm return" });
    const applied = main.getByText(ar ? "خصم من المستحق" : "Applied to this bill").locator("..");
    await quantity.fill(ar ? "٢" : "2");
    await reason.fill("Damaged");
    await expect(applied).toContainText("8.00");
    await expect(main).toContainText("32.00");
    await post("/supplier-bills/" + received.receipts[0].bill.id + "/payments", {
      amount: 35, method: "transfer", expectedRemainingAmount: 40,
    }, peer);
    const submit = async () => {
      const response = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(path + "/returns"));
      await confirm.click();
      return response;
    };
    const stale = await submit();
    expect(stale.status()).toBe(422);
    expect(stale.request().postDataJSON()).toMatchObject({ expectedAmount: 8, expectedRemainingAmount: 40 });
    await expect(main.getByRole("alert")).toContainText(ar ? "تغيّر الرصيد" : "The balance changed");
    await expect(applied).toContainText("5.00");
    await expect(main.getByText(ar ? "رصيد للمشتريات القادمة" : "Credit for future bills").locator("..")).toContainText("3.00");
    await expect(main.getByText(ar ? "المتبقي بعد الإرجاع" : "Due after return").locator("bdi")).toContainText("0.00");
    await expect(quantity).toHaveValue("2");
    await expect(reason).toHaveValue("Damaged");
    await expect(confirm).toBeDisabled();
    await main.getByRole("checkbox").check();
    const reviewed = await submit();
    expect(reviewed.status()).toBe(201);
    expect(reviewed.request().postDataJSON()).toMatchObject({ expectedAmount: 8, expectedRemainingAmount: 5 });
    expect((await reviewed.json()).data.receipts[0].bill).toMatchObject({ creditedAmount: 5, paidAmount: 35, remainingAmount: 0 });
    await expect(main).toContainText("Damaged");
  });
}

test("matching a previously paid invoice leaves transferable supplier credit without a cash movement", async ({ request, page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { headers, session } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const supplier = await post("/suppliers", { name: "Ramallah" });
  const product = await post("/products", { name: "Coffee", unit: "piece", price: 7, trackStock: true, stockQty: 0 });
  const bill = await post("/supplier-bills", { supplierId: supplier.id, totalAmount: 40, invoiceNumber: "1001" });
  await post("/supplier-bills/" + bill.id + "/payments", { amount: 40, method: "transfer" });
  const order = await post("/purchase-orders", { supplierId: supplier.id, items: [{ productId: product.id, quantity: 10, unitCost: 4 }] });
  const path = "/purchase-orders/" + order.id;
  await post(path + "/send", {});
  await post(path + "/receipts", { supplierInvoiceNumber: "1001", items: [{ itemId: order.items[0].id, acceptedQuantity: 10, unitCost: 4,
    backorderedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0 }] });
  await visit(page, session.token, "/purchase-orders?purchase=" + order.id);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Match bill").click();
  await button("Match an existing bill").click();
  await expect(page.getByRole("main")).toContainText("0.00");
  await button("Return to supplier").click();
  await page.getByRole("textbox", { name: /Return quantity/ }).fill("2");
  await page.getByLabel("Reason for return").fill("Damaged");
  await expect(page.getByRole("main")).toContainText("Credit for future bills");
  await button("Confirm return").click();
  await expect(page.getByRole("main")).toContainText("Damaged");
  const next = await post("/supplier-bills", { supplierId: supplier.id, totalAmount: 20, invoiceNumber: "1002" });
  await page.goto("/supplier-bills");
  await button("Apply credit").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox")).toHaveValue("8.00");
  await expect(dialog).toContainText("12.00");
  expect(await accessibilityFailures(page)).toEqual([]);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/supplier-credit-en.png" });
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(button("Apply credit")).toHaveCount(0);
  const bills = (await (await request.get(base + "/supplier-bills", { headers })).json()).data;
  expect(bills.find((b: {id: string}) => b.id === next.id)).toMatchObject({ creditedAmount: 8, remainingAmount: 12, paidAmount: 0, payments: [] });
  expect(bills.find((b: {id: string}) => b.id === bill.id)).toMatchObject({ creditedAmount: 0, remainingAmount: 0, paidAmount: 40 });
  await page.locator("summary").filter({ hasText: /20\.00/ }).first().click();
  await expect(page.getByText("Credits applied")).toBeVisible();
  expect(await accessibilityFailures(page)).toEqual([]);
});

for (const returning of [false, true]) {
  test("an acknowledged partial " + (returning ? "return" : "receipt") + " cannot post twice after reconnect", async ({ request, page }) => {
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const result = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
      expect(result.ok(), await result.text()).toBeTruthy();
      return (await result.json()).data;
    };
    const supplier = await post("/suppliers", { name: "Nablus" });
    const product = await post("/products", { name: "Coffee", price: 8, unit: "piece", trackStock: true, barcode: "000041", stockQty: 0 });
    const order = await post("/purchase-orders", { supplierId: supplier.id, items: [{ productId: product.id, quantity: 6, unitCost: 4 }] });
    const path = "/purchase-orders/" + order.id;
    await post(path + "/send", {});
    if (returning) await post(path + "/receipts", { supplierInvoiceNumber: "test1", createBill: true, billTotal: 24,
      items: [{ itemId: order.items[0].id, acceptedQuantity: 6, unitCost: 4, backorderedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0 }] });
    await visit(page, session.token, "/purchase-orders?purchase=" + order.id);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button(returning ? "Return to supplier" : "Receive delivery").click();
    const quantity = page.getByRole("textbox", { name: returning ? /Return quantity.*Coffee/ : /Accepted.*Coffee/ });
    await quantity.fill("2");
    if (returning) await page.getByLabel("Reason for return").fill("Broken bags");
    const commands: { key: string; data: string }[] = [];
    const endpoint = path + (returning ? "/returns" : "/receipts");
    await page.route("**" + endpoint, async route => {
      const sent = route.request();
      commands.push({ key: sent.headers()["idempotency-key"], data: sent.postData()! });
      if (commands.length !== 1) return route.continue();
      const result = await route.fetch();
      expect(result.status()).toBe(201);
      await route.abort("failed");
    });
    const confirm = button(returning ? "Confirm return" : "Confirm delivery");
    await confirm.click();
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    const reloaded = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === "GET", { timeout: 8000 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
    });
    expect((await reloaded).ok()).toBeTruthy();
    const retry = returning ? button("Try again") : confirm;
    await expect(retry).toBeEnabled();
    await expect(quantity).toBeDisabled();
    const replayed = page.waitForResponse(r => r.url().endsWith(endpoint));
    await retry.click();
    expect((await replayed).status()).toBe(200);
    expect(commands).toHaveLength(2);
    expect(commands[0]).toEqual(commands[1]);
    if (returning) expect(JSON.parse(commands[0].data)).toMatchObject({ expectedAmount: 8, expectedRemainingAmount: 24 });
    const saved = await request.get(base + path, { headers });
    const data = (await saved.json()).data;
    expect(data.receipts).toHaveLength(1);
    expect(data.returns).toHaveLength(returning ? 1 : 0);
    if (returning) expect(data.receipts[0].bill.remainingAmount).toBe(16);
    const lookup = await request.get(base + "/products/find-by-code?code=000041", { headers });
    expect((await lookup.json()).data.stockQty).toBe(returning ? 4 : 2);
  });
}

for (const locale of ["ar", "en"] as const) {
  test("same-name packs have distinct codes from receiving to supplier credit · " + locale, async ({ request, page }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const result = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
      expect(result.ok(), await result.text()).toBeTruthy();
      return (await result.json()).data;
    };
    const supplier = await post("/suppliers", { name: "Nablus" });
    const make = (barcode: string, sku?: string) => post("/products", {
      name: "Coffee", nameAr: "قهوة", barcode, sku, price: 9, unit: "piece", trackStock: true, stockQty: 0,
    });
    const first = await make("000041");
    const second = await make("000042", "Large");
    const order = await post("/purchase-orders", { supplierId: supplier.id, items: [first, second].map(p => ({ productId: p.id, quantity: 4, unitCost: 4 })) });
    await post("/purchase-orders/" + order.id + "/send", {});
    await visit(page, session.token, "/purchase-orders?purchase=" + order.id, locale);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const main = page.getByRole("main");
    await button(ar ? "استلام شحنة" : "Receive delivery").click();
    const accepted = (code: string) => main.getByRole("textbox", { name: new RegExp((ar ? "المقبول.*قهوة" : "Accepted.*Coffee") + ".*" + code) });
    await expect(accepted("000042")).toBeVisible();
    await expect(main).toContainText("Large");
    await expect(main).toContainText("000041");
    await accepted("000041").fill("٣");
    await accepted("000042").fill("٢");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await button(ar ? "تأكيد الاستلام" : "Confirm delivery").click();
    await button(ar ? "إرجاع للمورد" : "Return to supplier").click();
    const returned = main.getByRole("textbox", { name: ar ? /كمية الإرجاع.*قهوة.*000042/ : /Return quantity.*Coffee.*000042/ });
    await expect(returned).toBeVisible();
    await returned.fill("١");
    await main.getByLabel(ar ? "سبب الإرجاع" : "Reason for return").fill("Quality");
    expect(await accessibilityFailures(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await button(ar ? "تأكيد الإرجاع" : "Confirm return").click();
    await expect(main).toContainText("Quality");
    for (const [code, stock] of [["000041", 3], ["000042", 1]]) {
      const result = await request.get(base + "/products/find-by-code?code=" + code, { headers });
      expect((await result.json()).data.stockQty).toBe(stock);
    }
  });
}

async function expectUncovered(field: Locator) {
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  // Intersection alone still passes when the sticky totals cover the bottom few pixels.
  await expect.poll(() => field.evaluate(input => {
    const { left, width, top, bottom } = input.getBoundingClientRect();
    return [top + 1, bottom - 1].map(y => document.elementFromPoint(left + width / 2, y) === input);
  }), { message: "Both edges of the focused input should be reachable" }).toEqual([true, true]);
}

for (const locale of ["ar", "en"] as const) {
  for (const flow of ["draft", "return"] as const) {
    test(`purchase fields stay clear of sticky actions · ${flow} · ${locale}`, async ({ page, request }) => {
      const ar = locale === "ar";
      const returning = flow === "return";
      await page.setViewportSize({ width: 320, height: 568 });
      const { headers, session } = await shop(request, "blank");
      const post = async (path: string, data: object) => {
        const result = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
        expect(result.ok(), await result.text()).toBeTruthy();
        return (await result.json()).data;
      };
      const supplier = await post("/suppliers", { name: "Nablus" });
      const product = await post("/products", {
        name: "Coffee", nameAr: "قهوة", barcode: "001204", unit: "piece", price: 9, cost: 3, trackStock: true, stockQty: 0,
      });
      const main = page.getByRole("main");
      const button = (name: string) => main.getByRole("button", { name, exact: true });
      if (returning) {
        const order = await post("/purchase-orders", {
          supplierId: supplier.id, items: [{ productId: product.id, quantity: 10, unitCost: 4 }],
        });
        const path = "/purchase-orders/" + order.id;
        await post(path + "/send", {});
        await post(path + "/receipts", { supplierInvoiceNumber: "NB-01", createBill: true, billTotal: 40,
          items: [{ itemId: order.items[0].id, acceptedQuantity: 10, unitCost: 4,
            backorderedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0 }] });
        await visit(page, session.token, "/purchase-orders?purchase=" + order.id, locale);
        await button(ar ? "إرجاع للمورد" : "Return to supplier").click();
      } else {
        await visit(page, session.token, "/purchase-orders", locale);
        await button(ar ? "طلب شراء جديد" : "New purchase").click();
        await main.getByRole("combobox").selectOption({ label: "Nablus" });
        await main.getByRole("searchbox").fill("001204");
        await main.getByRole("button", { name: ar ? /قهوة/ : /Coffee/ }).click();
      }

      const quantity = main.getByRole("textbox", { name: returning
        ? (ar ? /كمية الإرجاع.*قهوة/ : /Return quantity.*Coffee/) : (ar ? /الكمية.*قهوة/ : /Qty.*Coffee/) });
      const next = returning ? main.getByLabel(ar ? "سبب الإرجاع" : "Reason for return")
        : main.getByRole("textbox", { name: ar ? /تكلفة الوحدة.*قهوة/ : /Unit cost.*Coffee/ });
      const action = button(returning ? (ar ? "تأكيد الإرجاع" : "Confirm return") : (ar ? "حفظ المسودة" : "Save draft"));
      await quantity.fill(ar ? "٢" : "2");
      await page.keyboard.press("Tab");
      await expectUncovered(next);
      await next.fill(returning ? "Quality" : ar ? "٤٫٠٠" : "4.00");
      await expect(action).toBeEnabled();
      await expect(action).toBeInViewport({ ratio: 1 });

      // Simulate the keyboard taking space while focus stays put. Do not scroll the field into view in the test.
      await page.setViewportSize({ width: 320, height: 360 });
      await expectUncovered(next);
      await page.keyboard.press("Shift+Tab");
      await expectUncovered(quantity);
      await page.keyboard.press("Tab");
      await expectUncovered(next);
      await expect(next).toHaveValue(returning ? "Quality" : "4.00");
      await expect(quantity).toHaveValue("2");
      await expect(action).toBeInViewport({ ratio: 1 });
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({
        path: process.env.POS_EVIDENCE_DIR + `/purchase-${flow}-keyboard-${locale}.png`,
      });
    });
  }
}
