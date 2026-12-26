import { expect, test, type APIRequestContext } from "@playwright/test";
import { base, bearer, shop, visit } from "./shop";

async function changeAccess(request: APIRequestContext, tenant: string, headers: Record<string, string>, action: "pause" | "resume") {
  const response = await request.get(base + "/admin/tenants/" + tenant + "/subscription", { headers });
  expect(response.ok()).toBeTruthy();
  const { id, revision } = (await response.json()).data;
  const result = await request.post(base + "/admin/subscriptions/" + id + "/" + action, {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { revision, reason: "Check interrupted tender" },
  });
  expect(result.ok()).toBeTruthy();
}

for (const locale of ["ar", "en"] as const) {
  for (const kind of ["sale", "local sale", "collection"] as const) {
    test(`cashier and signed-in owner without PIN recover one interrupted ${kind} · ${locale}`, async ({ page, request, browser, baseURL }) => {
      const ar = locale === "ar";
      const { owner, headers, session, adminHeaders } = await shop(request, "blank");
      const post = async (path: string, data: object) => {
        const result = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
        expect(result.ok()).toBeTruthy();
        return (await result.json()).data;
      };
      const read = async (path: string) => {
        const result = await request.get(base + path, { headers });
        expect(result.ok()).toBeTruthy();
        return (await result.json()).data;
      };
      const credentials = { username: "sara", password: "test-cashier-4321" };
      await post("/users", { ...credentials, role: "cashier", name: "سارة" });
      const drawer = await post("/cash-sessions", { openingFloat: 0 });
      const cashier = await post("/auth/login", { ...credentials, companyCode: owner.companyCode });
      const account = kind === "collection";
      let path = "/orders";
      let customerId = "";
      let productId = "";
      if (account) {
        customerId = (await post("/customers", { name: "Test Buyer", paymentTermsDays: 7 })).id;
        await post("/customers/" + customerId + "/opening-balance", { amount: 30, effectiveDate: "2025-01-01", note: "Opening" });
        path = "/customers/" + customerId + "/payments";
        await visit(page, cashier.token, "/customer-debts?customer=" + customerId, locale);
        await page.getByRole("button", { name: ar ? "تسجيل سداد" : "Record payment", exact: true }).click();
        await page.locator("#account-amount").fill(ar ? "١٠٫٠٠" : "10.00");
      } else {
        productId = (await post("/products", { name: "Coffee", nameAr: "قهوة", price: 10, unit: "piece",
          active: true, trackStock: true, stockQty: 4 })).id;
        await visit(page, cashier.token, "/pos", locale);
        await page.getByRole("button", { name: /^(Coffee|قهوة) / }).click();
        await page.locator("#cash-received").fill(ar ? "١٠٫٠٠" : "10.00");
      }
      await changeAccess(request, session.tenant.id, adminHeaders, "pause");
      const original = await (async () => {
        if (kind === "local sale") {
          await page.reload();
          await page.getByRole("button", { name: ar ? "مراجعة مبلغ مستلم" : "Review received money" }).click();
          return undefined;
        }
        const denied = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1" + path));
        await (account ? page.getByRole("dialog").getByRole("button", { name: ar ? "تأكيد" : "Confirm", exact: true })
          : page.locator(".pos-action-primary")).click();
        const response = await denied;
        expect(response.status()).toBe(409);
        return response.request();
      })();
      const stats = () => read("/cash-sessions/" + drawer.id + "/stats");
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
      if (original) await page.reload();
      if (account) await page.getByTestId("saved-tender-link").click();
      await page.getByRole("button", { name: ar ? "التحقّق من الدفعة المسجّلة" : "Verify recorded payment" }).click();
      const dialog = page.getByRole("dialog").last();
      await expect(dialog.locator("input[type=password]")).toHaveCount(0);
      await expect(dialog.getByTestId("request-owner-review")).toBeVisible();
      const requested = page.waitForRequest(r => r.url().endsWith("/staff/settlements/review"));
      await dialog.getByTestId("request-owner-review").click();
      const operation = (await requested).postDataJSON().operation;
      const { idempotencyKey: key, body } = operation;
      expect(operation.path).toBe(path.slice(1));
      expect(body.cashSessionId).toBe(drawer.id);
      if (original) {
        expect(key).toBe(original.headers()["idempotency-key"]);
        expect(body).toEqual(original.postDataJSON());
      } else {
        const saved = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.endsWith(".pending"))?.[1]);
        expect(JSON.parse(saved!).idempotencyKey).toBe(key);
      }
      const reference = dialog.getByTestId("payment-reference");
      await expect(reference).toHaveText(/^[0-9]{8}$/);
      const code = await reference.innerText();
      const ownerPage = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } });
      try {
        await visit(ownerPage, session.token, "/cash-sessions", locale);
        await ownerPage.getByRole("button", { name: ar ? "مراجعة دفعة الكاشير" : "Review cashier payment" }).click();
        const review = ownerPage.getByRole("dialog");
        await review.locator("#payment-reference").fill(ar ? code.replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[Number(d)]) : code);
        await review.getByTestId("find-payment").click();
        await expect(review).toContainText("سارة");
        await expect(review).toContainText("10.00");
        await expect(ownerPage.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
        expect(await review.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        await expect(review).toContainText(account ? "Test Buyer" : ar ? "قهوة" : "Coffee");
        await review.locator("#settlement-reason").fill(ar ? "راجعت المقبوض" : "Cash counted");
        const password = review.locator("#approval-pin");
        await password.fill("wrong-password");
        const approve = review.getByTestId("approve-verified");
        await expect(approve).toBeDisabled();
        await review.getByRole("checkbox").check();
        await approve.click();
        await expect(review.getByRole("alert")).toContainText(ar ? "كلمة مرور" : "password");
        await expect(password).toHaveValue("");
        await password.fill(owner.password);
        await approve.click();
        await expect(review).toHaveCount(0);
        expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
        for (const tab of [page, ownerPage]) {
          expect(await tab.evaluate(({ pass, code }) => [localStorage, sessionStorage].some(storage => {
            const data = JSON.stringify(storage);
            return data.includes(pass) || data.includes(code) || data.includes("approvalToken");
          }), { pass: owner.password, code })).toBe(false);
        }
        let receipt = "";
        await page.route("**/api/v1/staff/settlements", async route => {
          const input = route.request().postDataJSON();
          expect(Object.keys(input).sort()).toEqual(["operation", "review"]);
          expect(input.operation).toEqual({ path: path.slice(1), idempotencyKey: key, body });
          const result = await route.fetch();
          expect(result.status()).toBe(201);
          const data = (await result.json()).data;
          expect(data[account ? "createdByUserId" : "cashierId"]).toBe(cashier.user.id);
          receipt = data.id;
          await route.abort("failed");
        }, { times: 1 });
        await dialog.getByTestId("record-reviewed-payment").click();
        await expect(dialog.getByRole("alert")).toContainText(ar ? "نتأكد" : "confirm");
        expect(receipt).toBeTruthy();
        await page.reload();
        if (account) {
          const money = page.getByTestId("saved-tender");
          await expect(money).toContainText("CP-000002");
          await money.getByRole("button", { name: ar ? "تم" : "Done", exact: true }).click();
          await expect(money).toHaveCount(0);
        } else {
          await expect(page.locator("[data-receipt]")).toContainText("R-000001");
        }
        const retry = (data: object) => request.post(base + path, { headers: { ...bearer(cashier.token), "Idempotency-Key": key }, data });
        const replay = await retry(body);
        expect(replay.status()).toBe(200);
        expect((await replay.json()).data.id).toBe(receipt);
        await changeAccess(request, session.tenant.id, adminHeaders, "resume");
        expect((await retry({ ...body, note: "Changed" })).status()).toBe(422);
        expect((await (await retry(body)).json()).data.id).toBe(receipt);
        expect(await stats()).toMatchObject({ orders: account ? 0 : 1, expectedCash: 10 });
        if (account) {
          const ledger = await read("/customers/" + customerId);
          expect(ledger.customer.totalDebt).toBe(20);
          expect(ledger.movements).toHaveLength(2);
        } else {
          const products = await read("/products?active=all");
          expect(products.find((row: { id: string }) => row.id === productId).stockQty).toBe(3);
        }
      } finally {
        await ownerPage.close();
      }
    });
  }
}
