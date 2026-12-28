import { expect, test, type Page } from "@playwright/test";
import { platform } from "./platform";
import { base, menu as menuOrigin, shop, visit } from "./shop";

async function evidence(page: Page, name: string) {
  if (process.env.POS_EVIDENCE_DIR) {
    await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/menu-downgrade-" + name + ".png", animations: "disabled" });
  }
}

for (const locale of ["ar", "en"] as const) {
  test("Pro → Basic blocks an open WhatsApp basket and stale editor, Pro restores both · " + locale,
    async ({ page: visitor, request, context }) => {
      test.setTimeout(90_000);
      const ar = locale === "ar";
      const { tenant, owner, headers, session } = await shop(request);
      const slug = owner.companyCode;
      const menuPath = "/store/online-menu";
      const publicPath = "/api/v1/public/menu/" + slug;
      const read = async (path: string) => {
        const result = await request.get(base + path, { headers });
        expect(result.status(), path).toBe(200);
        return (await result.json()).data;
      };
      const create = async (path: string, data: object) => {
        const result = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
        expect(result.ok(), await result.text()).toBeTruthy();
        return (await result.json()).data;
      };
      const category = await create("/categories", { name: "Drinks", nameAr: "مشروبات" });
      const item = await create("/products", { name: "Sage tea", nameAr: "شاي بالميرمية", price: 4.25, cost: 1,
        categoryId: category.id, unit: "piece", productType: "retail_item", modifierGroupIds: [],
        active: true, trackStock: true, stockQty: 2, lowStockThreshold: 1 });
      const publish = await request.patch(base + menuPath, { headers, data: {
        ...await read(menuPath), slug, enabled: true, defaultLocale: locale, availabilityOverride: "open",
        serviceModes: ["pickup"], whatsappNumber: "970599123456", menuNote: "Market tea", menuNoteAr: "شاي السوق",
      } });
      expect(publish.status(), await publish.text()).toBe(200);
      const saved = await read(menuPath);
      expect(saved).toMatchObject({ available: true, enabled: true, slug, publishedAt: expect.any(String) });
      const ledger = async () => ({
        stock: (await read("/products")).find((row: { id: string }) => row.id === item.id)?.stockQty,
        orders: await read("/orders"), drawer: await read("/cash-sessions/current"),
      });
      const before = await ledger();
      expect(before.stock).toBe(2);

      // Intercept even popup navigations. Keep the restored request in the page instead of using the OS clipboard.
      const handoffs: string[] = [];
      await context.route(url => /(^|\.)(wa\.me|whatsapp\.com)$/i.test(url.hostname), route => {
        handoffs.push(new URL(route.request().url()).hostname);
        return route.fulfill({ status: 204 });
      });
      await visitor.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
      await visitor.setViewportSize({ width: 360, height: 740 });
      await visitor.goto(menuOrigin + "/" + slug);
      const name = ar ? "شاي بالميرمية" : "Sage tea";
      await visitor.getByRole("button", { name: new RegExp(name) }).click();
      await expect(visitor.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
      const basket = visitor.getByRole("dialog");
      await basket.getByRole("button", { name: ar ? /أضف للطلب/ : /Add to request/ }).click();
      await visitor.getByRole("button", { name: ar ? /مراجعة الطلب/ : /Review request/ }).click();
      await expect(basket).toContainText("4.25");
      const send = basket.getByRole("button", { name: ar ? /واتساب/ : /WhatsApp/ });
      await expect(send).toBeEnabled();

      const merchant = await context.newPage();
      await visit(merchant, session.token, "/settings?section=menu", locale);
      const pause = merchant.getByRole("button", { name: ar ? "إيقاف النشر" : "Pause menu", exact: true });
      const link = merchant.getByLabel(ar ? "رابط القائمة" : "Menu link", { exact: true });
      const share = merchant.getByRole("link", { name: ar ? "فتح القائمة" : "Open menu", exact: true });
      const qr = merchant.getByRole("link", { name: ar ? "تنزيل رمز QR" : "Download QR code" });
      await expect(link).toHaveValue(slug);
      await expect(share).toHaveAttribute("href", saved.publicUrl);
      await expect(qr).toBeVisible();
      await expect(pause).toBeEnabled();

      const admin = await context.newPage();
      const { get } = await platform(admin, request, "/tenants?tenant=" + tenant.id + "&tab=subscription", locale);
      const changePlan = async (planId: "plan_basic" | "plan_pro") => {
        await admin.getByTestId("action-change-plan").click();
        await admin.locator("#termsPlan").selectOption(planId);
        const preview = admin.getByTestId("terms-preview");
        if (planId === "plan_basic") {
          await expect(preview).toContainText(ar ? "ستتوقف القائمة الإلكترونية فورًا" : "The online menu stops immediately");
          await evidence(admin, "warning-" + locale);
        }
        await admin.locator("#termsReason").fill("Menu acceptance " + planId);
        await admin.getByTestId("confirm-terms").click();
        await expect(preview).toHaveCount(0);
        expect(await get("/tenants/" + tenant.id + "/subscription")).toMatchObject({ planId, status: "active" });
      };
      await changePlan("plan_basic");
      expect((await request.get(base + "/public/menu/" + slug)).status()).toBe(404);

      // Keep this very same basket open through both plan changes.
      const check = () => visitor.waitForResponse(r => new URL(r.url()).pathname === publicPath + "/check" && r.request().method() === "POST");
      const denied = check();
      await send.click();
      const response = await denied;
      expect(response.status()).toBe(404);
      expect(response.request().postDataJSON()).toEqual({ lines: [{ key: item.id, quantity: 1 }] });
      await expect(basket.getByRole("alert")).toContainText(ar ? "احتفظنا بطلبك هنا" : "Your request is still here");
      await expect(basket).toContainText(name);
      await expect(basket).toContainText("4.25");
      await expect(basket.getByRole("textbox")).toHaveCount(0);
      const copy = basket.getByRole("button", { name: ar ? "نسخ" : "Copy", exact: true });
      const recheck = basket.getByRole("button", { name: ar ? "تحقّق من التوفر مجددًا" : "Check availability again" });
      await expect(send.or(copy)).toHaveCount(0);
      await expect(recheck).toBeEnabled();
      const header = visitor.locator("header .open");
      const unknown = ar ? "التوفر غير مؤكّد" : "Availability unconfirmed";
      await expect(header).toContainText(unknown);
      await expect(header).not.toContainText(ar ? "نستقبل الطلبات" : "Open for requests");
      await evidence(visitor, "blocked-" + locale);
      await visitor.keyboard.press("Escape");
      await expect(basket).toHaveCount(0);
      await expect(header).toContainText(unknown);
      await visitor.getByRole("button", { name: ar ? /مراجعة الطلب/ : /Review request/ }).click();
      await expect(recheck).toBeEnabled();
      await expect(send.or(copy)).toHaveCount(0);
      expect(handoffs).toEqual([]);

      // The editor also predates the change. A rejected pause must not unpublish the saved menu.
      await pause.click();
      const rejected = merchant.waitForResponse(r => r.url().endsWith(menuPath) && r.request().method() === "PATCH");
      await merchant.getByRole("alertdialog").getByRole("button", { name: ar ? "تأكيد الإيقاف" : "Confirm pause" }).click();
      expect((await rejected).status()).toBe(403);
      const excluded = merchant.getByText(ar ? /غير مشمولة في هذه الخطة/ : /not included in this plan/i);
      await expect(excluded).toBeVisible();
      await expect(pause).toHaveCount(0);
      await evidence(merchant, "stale-editor-" + locale);
      const live = merchant.getByText(ar ? "منشورة" : "Published", { exact: true });
      await expect(share.or(qr).or(live), "Hide sharing and live status after the 403").toHaveCount(0);
      await merchant.reload();
      await expect(excluded).toBeVisible({ timeout: 15000 });
      await expect(link.or(share).or(qr)).toHaveCount(0);
      await expect(merchant.getByRole("button", { name: ar ? /^(نشر القائمة|تحديث القائمة|إيقاف النشر|حفظ المسودة)$/ :
        /^(Publish menu|Update menu|Pause menu|Save draft)$/ })).toHaveCount(0);
      await evidence(merchant, "excluded-" + locale);
      expect(await read(menuPath)).toEqual({ ...saved, available: false });
      expect(await ledger()).toEqual(before);

      await changePlan("plan_pro");
      expect(await read(menuPath)).toEqual(saved);
      expect((await request.get(base + "/public/menu/" + slug)).status()).toBe(200);
      await merchant.reload();
      await expect(link).toHaveValue(slug);
      await expect(share).toHaveAttribute("href", saved.publicUrl);
      await expect(qr).toBeVisible();
      await expect(pause).toBeEnabled();
      const retry = check();
      await recheck.press("Enter");
      expect((await retry).status()).toBe(200);
      await expect(header).toContainText(ar ? "نستقبل الطلبات" : "Open for requests");
      await expect(send).toBeEnabled();
      await expect(basket.getByRole("textbox")).toHaveCount(0);
      expect(handoffs).toEqual([]);
      const copyCheck = check();
      await copy.click();
      expect((await copyCheck).status()).toBe(200);
      const message = basket.getByRole("textbox", { name: ar ? "نص الطلب" : "Request text" });
      await expect(message).toHaveValue(new RegExp(name));
      await expect(message).toHaveValue(/4\.25/);
      await expect(send).toHaveCount(0);
      await basket.getByRole("button", { name: ar ? "تحديد النص كاملًا" : "Select all text" }).click();
      await expect(message).toBeFocused();
      await expect(message).toHaveJSProperty("selectionStart", 0);
      await expect(message).toHaveJSProperty("selectionEnd", (await message.inputValue()).length);
      await evidence(visitor, "restored-" + locale);
      expect(handoffs).toEqual([]);
      expect(await ledger()).toEqual(before);
    });
}
