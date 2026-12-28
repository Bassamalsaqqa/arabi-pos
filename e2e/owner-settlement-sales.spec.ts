import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function changeTrading(request: APIRequestContext, tenant: string, headers: Record<string, string>, action: "pause" | "resume") {
  const subscription = await request.get(base + "/admin/tenants/" + tenant + "/subscription", { headers });
  expect(subscription.ok()).toBeTruthy();
  const { id, revision } = (await subscription.json()).data;
  const result = await request.post(base + "/admin/subscriptions/" + id + "/" + action, {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { revision, reason: "Interrupted sale" },
  });
  expect(result.ok()).toBeTruthy();
}

async function mixedSale(page: Page, ar: boolean) {
  const dialog = page.getByRole("dialog");
  for (const credit of [true, false]) {
    await page.getByRole("button", { name: /Other methods|طرق أخرى/ }).click();
    await dialog.getByRole("button", { name: credit ? /^(Store credit|رصيد المتجر)$/ : /^(On account|آجل)$/ }).click();
    if (credit) await dialog.getByRole("button", { name: /0590000111/ }).click();
    await expect(dialog.getByText("Aya", { exact: true })).toBeVisible();
    await dialog.locator("#split-amount").fill(credit ? "3" : "4");
    await dialog.getByRole("button", { name: credit ? /Record payment|تسجيل الدفعة/ : /Add to account|سجّل عالحساب/ }).click();
    await expect(dialog).toHaveCount(0);
  }
  await page.locator("#cash-received").fill(ar ? "٣٫٠٠" : "3.00");
}

async function discountedSale(page: Page, ar: boolean, reason: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Large|كبير/ }).click();
  await dialog.getByRole("button", { name: /Add to ticket|إضافة للفاتورة/ }).click();
  await page.getByRole("button", { name: /^(Increase quantity Coffee|زيادة الكمية قهوة)/ }).click();
  await page.getByRole("button", { name: /^(Discount Coffee|خصم قهوة)/ }).click();
  await dialog.locator("#controlled-discount-value").fill(ar ? "٢٫٥٠" : "2.50");
  await dialog.locator("#discount-reason").click();
  await page.getByRole("option", { name: ar ? "سبب آخر" : "Other reason" }).click();
  await dialog.locator("#controlled-discount-note").fill(reason);
  await dialog.getByRole("button", { name: /Apply discount|تطبيق الخصم/ }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: ar ? "خصم" : "Discount", exact: true }).last().click();
  await dialog.locator("#discount-type").click();
  await page.getByRole("option", { name: ar ? "نسبة مئوية" : "Percentage" }).click();
  await dialog.locator("#controlled-discount-value").fill(ar ? "٢٠" : "20");
  await dialog.getByRole("button", { name: /Apply discount|تطبيق الخصم/ }).click();
  await expect(page.locator(".till-amounts")).toContainText("16.00");
  await page.locator("#cash-received").fill(ar ? "٢٥" : "25");
  await expect(page.getByTestId("change-due")).toContainText("9.00");
}

for (const locale of ["ar", "en"] as const) {
  for (const kind of ["cash with store credit and debt", "above-limit discount and change", "above-limit discount after renewal and reload",
    "discount with a fresh supervisor PIN after renewal"] as const) {
    test(`owner reviews the original ${kind} on a second device after cutoff · ${locale}`, async ({ page, request, browser, baseURL }) => {
      const ar = locale === "ar";
      const mixed = kind === "cash with store credit and debt";
      const supervisor = kind === "discount with a fresh supervisor PIN after renewal";
      const renewed = supervisor || kind === "above-limit discount after renewal and reload";
      const { headers, owner, session, adminHeaders } = await shop(request, "blank");
      const post = async (path: string, data: object) => {
        const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
        expect(response.ok(), await response.text()).toBeTruthy();
        return (await response.json()).data;
      };
      const read = async (path: string) => {
        const response = await request.get(base + path, { headers });
        expect(response.ok()).toBeTruthy();
        return (await response.json()).data;
      };
      const drawer = await post("/cash-sessions", { openingFloat: 0 });
      const stats = () => read("/cash-sessions/" + drawer.id + "/stats");
      const category = await post("/categories", { name: "Drinks" });
      const product = { categoryId: category.id, unit: "piece", active: true, trackStock: true, stockQty: 4 };
      let customerId = "";
      const modifierGroupIds: string[] = [];
      if (mixed) {
        customerId = (await post("/customers", { name: "Aya", phone: "0590000111", creditLimit: 4, paymentTermsDays: 14 })).id;
        const bread = await post("/products", { ...product, name: "Bread", price: 3 });
        const sale = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: bread.id, quantity: 1 }],
          payments: [{ method: "cash", amount: 3, tenderedAmount: 3, changeAmount: 0 }] });
        const refund = { cashSessionId: drawer.id, originalOrderId: sale.id, customerId, refundMethod: "store_credit",
          mode: "refund", reasonCode: "changed_mind", reason: "Requested credit",
          lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }] };
        const { quoteId } = await post("/orders/refunds/quote", refund);
        await post("/orders/refunds", { ...refund, quoteId });
      } else {
        const group = await post("/modifier-groups", { name: "Size", nameAr: "الحجم", selectionType: "single", required: true,
          minSelect: 1, maxSelect: 1, options: [{ name: "Large", nameAr: "كبير", priceDelta: 1.25 }] });
        modifierGroupIds.push(group.id);
      }
      const coffee = await post("/products", { ...product, name: "Coffee", nameAr: "قهوة", price: 10, modifierGroupIds });
      const credentials = { username: "sara", password: "test-cashier-4321" };
      await post("/users", { ...credentials, role: "cashier", name: "سارة" });
      const cashier = await post("/auth/login", { ...credentials, companyCode: owner.companyCode });
      await visit(page, cashier.token, "/pos", locale);
      await page.getByRole("button", { name: /^(Coffee|قهوة) / }).click();
      const reason = ar ? "تأخر الطلب" : "Late order";
      if (mixed) await mixedSale(page, ar);
      else await discountedSale(page, ar, reason);

      await changeTrading(request, session.tenant.id, adminHeaders, "pause");
      const original = await (async () => {
        if (!mixed) return;
        const denied = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
        await page.locator(".pos-action-primary").click();
        const response = await denied;
        expect(response.status()).toBe(409);
        return response.request();
      })();
      await page.reload();
      if (!mixed) await page.getByRole("button", { name: ar ? "مراجعة مبلغ مستلم" : "Review received money" }).click();
      await page.getByRole("button", { name: ar ? "التحقّق من الدفعة المسجّلة" : "Verify recorded payment" }).click();
      const requested = page.waitForResponse(r => r.url().endsWith("/staff/settlements/review"));
      await page.getByTestId("request-owner-review").click();
      const started = await requested;
      const { operation } = started.request().postDataJSON();
      const reviewIdentity = (await started.json()).data;
      expect(operation.path).toBe("orders");
      if (original) {
        expect(operation.idempotencyKey).toBe(original.headers()["idempotency-key"]);
        expect(operation.body).toEqual(original.postDataJSON());
        expect(operation.body.payments).toMatchObject([{ method: "store_credit", amount: 3, customerId },
          { method: "debt", amount: 4, customerId }, { method: "cash", amount: 3, tenderedAmount: 3 }]);
      } else {
        expect(operation.body.payments).toEqual([{ method: "cash", amount: 16, tenderedAmount: 25, changeAmount: 9 }]);
      }
      const reference = page.getByTestId("payment-reference");
      await expect(reference).toHaveText(/^[0-9]{8}$/);
      const code = await reference.innerText();
      const ownerPage = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } });
      try {
        await visit(ownerPage, session.token, "/cash-sessions", locale);
        await ownerPage.getByRole("button", { name: ar ? "مراجعة دفعة الكاشير" : "Review cashier payment" }).click();
        const review = ownerPage.getByRole("dialog");
        await review.locator("#payment-reference").fill(code);
        await review.getByTestId("find-payment").click();
        await expect(review).toContainText("سارة");
        await expect(ownerPage.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
        const amount = async (label: string, value: string) => {
          const row = review.locator("dl > div").filter({ has: ownerPage.getByText(label, { exact: true }) });
          await expect(row).toHaveCount(1);
          await expect(row.locator("dd").first()).toContainText(value);
        };
        const line = review.getByRole("listitem").filter({ hasText: ar ? "قهوة" : "Coffee" });
        await expect(line).toBeVisible();
        await amount(ar ? "الإجمالي" : "Total", mixed ? "10.00" : "16.00");
        if (mixed) {
          await expect(review).toContainText("Aya");
          await expect(review).toContainText("••••0111");
          await expect(review).toContainText(ar ? "المبلغ المستلم" : "Money received");
          await expect(review).toContainText(ar ? "حساب الزبون" : "Customer account");
          await amount(ar ? "نقداً" : "Cash", "3.00");
          await amount(ar ? "رصيد المتجر" : "Store credit", "3.00");
          await amount(ar ? "آجل" : "On account", "4.00");
        } else {
          await expect(line).toContainText(/×\s*2/);
          await amount(ar ? "السعر الأساسي" : "Base price", "10.00");
          await amount(ar ? "كبير" : "Large", "1.25");
          await amount(ar ? "مجموع الصنف" : "Item subtotal", "22.50");
          await amount(ar ? "خصم الصنف" : "Item discount", "2.50");
          await amount(ar ? "حصة الصنف من خصم الفاتورة" : "Share of ticket discount", "4.00");
          await amount(ar ? "الصنف بعد الخصم" : "Item after discounts", "16.00");
          await expect(line).toContainText(ar ? "سبب آخر" : "Other reason");
          await expect(line).toContainText(reason);
          await amount(ar ? "المجموع قبل الخصم" : "Before discounts", "22.50");
          await amount(ar ? "خصم الفاتورة" : "Ticket discount", "4.00");
          await expect(review).toContainText("20%");
          await expect(review).toContainText(ar ? "عرض ترويجي" : "Promotion");
          await amount(ar ? "إجمالي الخصومات" : "Total discounts", "6.50");
          await expect(review).toContainText(ar ? "هذا الخصم يحتاج إلى موافقتك" : "This discount requires your approval");
          await amount(ar ? "النقد المستلم" : "Cash received", "25.00");
          await amount(ar ? "الباقي" : "Change", "9.00");
          await amount(ar ? "صافي النقد بعد الباقي" : "Cash applied", "16.00");
        }
        expect(await review.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        await review.locator("#settlement-reason").fill(ar ? "راجعت الفاتورة والنقد" : "Checked sale and cash");
        await review.locator("#approval-pin").fill(owner.password);
        const approve = review.getByTestId("approve-verified");
        await expect(approve).toBeDisabled();
        await review.getByRole("checkbox").check();
        await approve.click();
        await expect(review).toHaveCount(0);
        expect(await stats()).toMatchObject({ orders: mixed ? 1 : 0, expectedCash: mixed ? 3 : 0 });
        if (mixed) expect((await read("/customers/" + customerId)).customer).toMatchObject({ totalDebt: 0, storeCreditBalance: 3 });

        const writes: string[] = [];
        let approverId = session.user.id;
        const checked = ar ? "طابقت النقد والباقي" : "Matched cash and change";
        if (renewed) {
          await changeTrading(request, session.tenant.id, adminHeaders, "resume");
          if (supervisor) {
            // A configured supervisor supersedes the short-lived password decision.
            approverId = (await post("/users", { name: "Layla", username: "lead", role: "manager", password: "test-supervisor-54321", pin: "4231" })).id;
            await page.setViewportSize({ width: 375, height: 812 });
          }
          page.on("request", req => {
            if (req.method() === "POST" && /\/(orders|staff\/(approvals|settlements(\/review)?))$/.test(req.url())) {
              writes.push(new URL(req.url()).pathname);
            }
          });
          const journal = () => page.evaluate(() => Object.entries(localStorage)
            .filter(([key]) => /\.(pending|accepted)$/.test(key)).sort());
          const saved = await journal();
          expect(saved).toHaveLength(2);
          const resumed = page.waitForResponse(r => r.url().endsWith("/staff/settlements/resume"));
          await page.reload();
          const found = await resumed;
          expect(found.request().postDataJSON()).toEqual({ operation });
          expect((await found.json()).data).toEqual(supervisor ? { state: "unavailable" } : { state: "approved", review: reviewIdentity });
          const recovery = page.getByRole("dialog");
          if (supervisor) {
            const verify = recovery.getByRole("button", { name: ar ? "التحقّق مع المشرف" : "Verify with a supervisor" });
            await expect(verify).toBeEnabled();
            await expect(recovery.getByTestId("record-reviewed-payment")).toHaveCount(0);
            await expect(recovery.getByTestId("payment-reference")).toHaveCount(0);
            await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
            await verify.press("Enter");
            for (const value of ["Layla", "2.50", "20%", "4.00", reason, ar ? "عرض ترويجي" : "Promotion"]) {
              await expect(recovery).toContainText(value);
            }
            expect(await recovery.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
            await recovery.locator("#settlement-reason").fill(checked);
            await recovery.locator("#approval-pin").fill(ar ? "٤٢٣١" : "4231");
            await expect(recovery.getByTestId("approve-verified")).toBeDisabled();
            await recovery.getByRole("checkbox").check();
          } else {
            await expect(recovery.getByTestId("record-reviewed-payment")).toBeEnabled();
            await expect(recovery).toContainText(ar ? "وافق المالك" : "The owner approved");
          }
          for (const value of ["16.00", "25.00", "9.00"]) await expect(recovery).toContainText(value);
          await expect(recovery.getByTestId("request-owner-review")).toHaveCount(0);
          await expect(recovery.getByRole("button", { name: ar ? "إعادة إرسال البيع نفسه" : "Retry the same sale" })).toHaveCount(0);
          expect(await journal()).toEqual(saved);
          expect(await page.evaluate(({ reviewId, reference }) => [localStorage, sessionStorage].some(storage => {
            const values = JSON.stringify(storage);
            return values.includes(reviewId) || values.includes(reference) || values.includes("approvalToken");
          }), reviewIdentity)).toBe(false);
          expect(writes).toEqual([]);
          expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
        }
        const posted = page.waitForResponse(r => r.url().endsWith("/staff/settlements"));
        await page.getByTestId(supervisor ? "approve-verified" : "record-reviewed-payment").click();
        const response = await posted;
        expect(response.request().postDataJSON()).toEqual(supervisor
          ? { operation, approverUserId: approverId, pin: "4231", verified: true, reason: checked }
          : { operation, review: reviewIdentity });
        if (renewed) expect(writes).toEqual(["/api/v1/staff/settlements"]);
        expect(response.status()).toBe(201);
        const receipt = (await response.json()).data;
        expect(receipt).toMatchObject({ cashierId: cashier.user.id, total: mixed ? 10 : 16 });
        await expect(page.locator("[data-receipt]")).toContainText(receipt.receiptNumber);
        expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /\.(pending|accepted)$/.test(key)))).toEqual([]);
        if (mixed) {
          const book = await read("/customers/" + customerId);
          expect(book.customer).toMatchObject({ totalDebt: 4, storeCreditBalance: 0 });
          expect(book.movements).toMatchObject([{ orderId: receipt.id, amount: 4 }]);
          expect(book.storeCreditMovements).toHaveLength(2);
          expect(book.storeCreditMovements).toContainEqual(expect.objectContaining({ orderId: receipt.id, amount: 3, balanceAfter: 0 }));
          expect(await stats()).toMatchObject({ orders: 2, expectedCash: 6, creditRedeemed: 3, debtAdded: 4 });
        } else {
          expect(receipt).toMatchObject({ discountApprovedByUserId: approverId, subtotal: 22.5, discount: 6.5,
            items: [{ productId: coffee.id, quantity: 2, discount: { reasonNote: reason }, orderDiscountShare: 4 }],
            payments: [{ method: "cash", amount: 16, tenderedAmount: 25, changeAmount: 9 }] });
          expect(await stats()).toMatchObject({ orders: 1, expectedCash: 16, discounts: 6.5 });
        }
        const products = await read("/products?active=all");
        expect(products.find((item: { id: string }) => item.id === coffee.id).stockQty).toBe(mixed ? 3 : 2);
      } finally {
        await ownerPage.close();
      }
    });
  }
}
