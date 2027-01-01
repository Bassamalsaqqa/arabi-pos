import { expect, test } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, bearer, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("a rejected transfer stays in transit until physically returned · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { adminHeaders, tenant, session, login } = await shop(request, "blank");
    const post = async (headers: Record<string, string>, path: string, data: object) => {
      const response = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const target = await post(adminHeaders, "/admin/tenants/" + tenant.id + "/stores", { name: "Nablus", nameAr: "نابلس" });
    const destination = await post(bearer((await login()).token), "/auth/select-store", { storeId: target.id });
    for (const [token, cost, stockQty] of [[session.token, 2, 10], [destination.token, 1, 0]] as const) {
      await post(bearer(token), "/products", { name: "Lemon", nameAr: "ليمون", unit: "piece", barcode: "001106", price: 4, trackStock: true, stockQty, cost });
    }
    await visit(page, session.token, "/inventory-transfers", locale);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const main = page.getByRole("main");
    const dialog = page.getByRole("dialog");
    const check = async (key: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      expect(await accessibilityFailures(page)).toEqual([]);
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/transfer-" + key + "-" + locale + ".png" });
    };
    await button(ar ? "تحويل جديد" : "New transfer").click({ timeout: 5000 });
    await main.getByRole("combobox").selectOption(target.id);
    await main.getByRole("searchbox").fill("001106");
    await main.getByRole("button", { name: ar ? /ليمون/ : /Lemon/ }).first().click();
    const qty = main.getByRole("textbox", { name: ar ? /الكمية.*ليمون/ : /Qty.*Lemon/ });
    const scanner = main.getByRole("searchbox");
    await scanner.fill("001106");
    await scanner.press("Tab");
    await expect(qty).toBeFocused();
    await expect(qty).toHaveValue("1");
    await qty.fill("٥");
    await qty.press("Enter");
    await expect(scanner).toBeFocused();
    await check("draft");
    await button(ar ? "حفظ المسودة" : "Save draft").click();
    const send = ar ? "إرسال المخزون" : "Dispatch stock";
    await button(send).click();
    await dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm" }).click();
    await expect(main).toContainText(ar ? "قيد النقل" : "In transit");
    const path = new URL(page.url()).pathname + new URL(page.url()).search;
    await visit(page, destination.token, path, locale);
    await button(ar ? "استلام المخزون" : "Receive stock").click();
    const amount = main.getByRole("textbox", { name: ar ? /المستلم.*ليمون/ : /Received.*Lemon/ });
    if (!ar) {
      await page.evaluate(() => Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: () => Promise.reject(new DOMException("Denied in fixture", "NotAllowedError")),
      }));
      const camera = main.getByRole("button", { name: "Scan with camera" });
      const original = await amount.inputValue();
      await camera.click();
      await expect(dialog).toContainText("Allow camera access");
      await page.keyboard.press("Escape");
      await expect(camera).toBeFocused();
      await expect(amount).toHaveValue(original);
    }
    await amount.fill("6");
    const receive = button(ar ? "تأكيد الاستلام" : "Confirm delivery");
    await expect(receive).toBeDisabled();
    await amount.fill("3");
    await check("receive");
    if (ar) {
      const keys: string[] = [];
      await page.route("**/inventory-transfers/*/receipts", async route => {
        keys.push(route.request().headers()["idempotency-key"]);
        if (keys.length > 1) return route.continue();
        expect((await route.fetch()).status()).toBe(201);
        return route.abort("failed");
      });
      await receive.click();
      await expect(main.getByRole("alert")).toBeVisible();
      const refreshed = page.waitForResponse(r => r.request().method() === "GET" && r.url().includes("/inventory-transfers/"));
      await page.evaluate(() => {
        window.dispatchEvent(new Event("offline"));
        window.dispatchEvent(new Event("online"));
      });
      expect((await refreshed).ok()).toBeTruthy();
      await expect(amount).toBeDisabled();
      await receive.click();
      await expect.poll(() => keys.length).toBe(2);
      expect(keys[0]).toBe(keys[1]);
    } else await receive.click();
    await expect(main).toContainText(ar ? "استلام جزئي" : "Partly received");
    await check("partial");
    await button(ar ? "تسجيل فرق" : "Record discrepancy").click();
    await dialog.getByRole("combobox").selectOption("rejected");
    await dialog.getByRole("textbox", { name: ar ? "الكمية" : "Qty", exact: true }).fill("2");
    await dialog.getByRole("textbox", { name: ar ? "السبب" : "Reason" }).fill("Wrong pack");
    const confirm = dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm", exact: true });
    await check("reject");
    await confirm.click();
    await expect(main).toContainText("Wrong pack");
    await expect(button(ar ? "استلام المخزون" : "Receive stock")).toHaveCount(0);
    const item = async (token: string) => (await (await request.get(base + "/products/find-by-code?code=001106", { headers: bearer(token) })).json()).data;
    expect(await item(destination.token)).toMatchObject({ stockQty: 3, cost: 1 });
    expect(await item(session.token)).toMatchObject({ stockQty: 5, cost: 2 });
    await visit(page, session.token, path, locale);
    await button(ar ? "تسوية المرفوض" : "Resolve rejected stock").click();
    await dialog.getByRole("combobox").selectOption("returned");
    await dialog.getByRole("textbox", { name: ar ? "الكمية" : "Qty", exact: true }).fill("2");
    await dialog.getByRole("textbox", { name: ar ? "السبب" : "Reason" }).fill("Back on shelf");
    await confirm.click();
    await expect(main).toContainText("Back on shelf");
    await check("resolved");
    expect(await item(session.token)).toMatchObject({ stockQty: 7, cost: 2 });
    expect(await item(destination.token)).toMatchObject({ stockQty: 3, cost: 1 });
  });
}
