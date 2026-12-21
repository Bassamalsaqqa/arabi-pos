import { expect, test } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("staff changes protect inactive logins, PINs and an owner editing their own name · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { headers, session } = await shop(request, "blank");
    await visit(page, session.token, "/users", locale);
    const dialog = page.getByRole("dialog");
    const main = page.getByRole("main");
    const save = dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true });
    const name = () => dialog.getByRole("textbox", { name: ar ? "الاسم" : "Name", exact: true });
    const check = async (step: string) => {
      expect(await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth)).toBeTruthy();
      expect(await accessibilityFailures(page)).toEqual([]);
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + step + "-" + locale + ".png" });
    };
    await main.getByRole("button", { name: ar ? "إضافة مستخدم" : "Add user" }).click();
    const inputs = dialog.locator("input");
    await inputs.nth(0).fill("Rana Haddad");
    await inputs.nth(1).fill("Rana");
    await inputs.nth(2).fill("new-login-test");
    const pin = dialog.locator('input[inputmode="numeric"]');
    await pin.fill("۱۲۳۴-");
    await expect(save).toBeDisabled();
    await expect(dialog.getByRole("alert")).toContainText(ar ? "أرقام" : "digits");
    await pin.fill("1234567");
    await expect(save).toBeDisabled();
    await pin.fill("٠١٢٣");
    await expect(pin).toHaveValue("0123");
    await dialog.getByRole("switch").click();
    await check("staff-add");
    const attempts: string[] = [];
    await page.route("**/api/v1/users", async route => {
      if (route.request().method() !== "POST") return route.continue();
      attempts.push(route.request().headers()["idempotency-key"]);
      if (attempts.length !== 1) return route.continue();
      expect((await route.fetch()).status()).toBe(201);
      await route.abort("failed");
    });
    await save.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(pin).toBeDisabled();
    await save.click();
    await expect(dialog).toBeHidden();
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toBeTruthy();
    expect(attempts[1]).toEqual(attempts[0]);
    const member = main.getByRole("listitem").filter({ hasText: "Rana Haddad" });
    await expect(member).toContainText(ar ? "موقوف" : "Inactive");
    await check("staff");
    await main.getByRole("button", { name: /Shop Owner/ }).click();
    await expect(dialog.getByRole("switch")).toBeDisabled();
    await dialog.getByRole("combobox").selectOption("manager");
    await dialog.getByRole("combobox").selectOption("owner");
    await expect(save).toBeDisabled();
    await name().fill("Owner Name");
    const changed = page.waitForRequest(r => r.url().includes("/users/") && r.method() === "PATCH");
    await save.click();
    expect((await changed).postDataJSON()).toEqual({ name: "Owner Name" });
    await expect(dialog).toBeHidden();
    await expect(main).toContainText("Owner Name");
    const members = (await (await request.get(base + "/users", { headers })).json()).data;
    expect(members.filter((user: { username: string }) => user.username === "rana"))
      .toMatchObject([{ active: false, pinConfigured: true, role: "cashier" }]);
    await member.getByRole("button").click();
    await dialog.getByRole("switch").click();
    await dialog.getByRole("combobox").selectOption("manager");
    await save.click();
    await expect(dialog).toContainText("Rana Haddad");
    await expect(dialog).toContainText("rana");
    await expect(dialog).toContainText(ar ? "سوق فلسطين" : "Palestine Market");
    await expect(dialog).toContainText(ar ? "رام الله" : "Ramallah");
    await expect(dialog).toContainText(ar ? "من كاشير إلى مدير" : "From Cashier to Manager");
    await expect(dialog).toContainText(ar ? "تسجيل الدخول من جديد" : "sign in again");
    await expect(dialog).toContainText(ar ? "تعديل المخزون" : "adjust stock");
    const reason = dialog.getByRole("textbox", { name: ar ? "سبب تغيير الدور" : "Reason for role change" });
    const confirm = dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm", exact: true });
    await expect(confirm).toBeDisabled();
    await reason.fill("  ١٢٣... ");
    await expect(confirm).toBeDisabled();
    const note = ar ? "تغطية الوردية المسائية" : "Cover the evening shift";
    await reason.fill("  " + note + "  ");
    await check("staff-confirm");
    // Let the real API reject a lost field. Keep the draft and retry the corrected request.
    await page.route("**/api/v1/users/*", route => {
      const body = route.request().postDataJSON();
      return route.continue({ postData: { ...body, reason: "" } });
    }, { times: 1 });
    await confirm.click();
    await expect(dialog.getByRole("alert")).toContainText(ar ? "اكتب السبب" : "Give a reason");
    await expect(reason).toHaveValue("  " + note + "  ");
    await reason.fill(note);
    const promotion = page.waitForRequest(r => r.url().includes("/users/") && r.method() === "PATCH");
    await confirm.click();
    expect((await promotion).postDataJSON()).toEqual({ active: true, role: "manager", reason: note });
    await expect(dialog).toBeHidden();
    await expect(member).toContainText(ar ? "مدير" : "Manager");
    await main.getByRole("button", { name: ar ? "الصلاحيات" : "Permissions", exact: true }).click();
    await expect(main.getByText(ar ? "إدارة المستخدمين" : "Manage users", { exact: true })).toBeVisible();
    await check("staff-permissions");
  });
}

for (const locale of ["ar", "en"] as const) {
  test("the active branch, employee and register stay distinct on a small till · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { session, headers } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const result = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(result.ok(), await result.text()).toBeTruthy();
      return (await result.json()).data;
    };
    const first = await post("/registers", { name: "Front", code: "REG-1" });
    const second = await post("/registers", { name: "Front", code: "REG-2" });
    for (const username of ["till1", "till2"]) {
      await post("/users", { name: "Rana", username, role: "cashier", password: "Password111", pin: "6214" });
    }
    await post("/registers/select", { registerId: first.id });
    await post("/cash-sessions", { openingFloat: 0 });
    await visit(page, session.token, "/pos", locale);
    for (const width of [1024, 768, 360]) {
      await page.setViewportSize({ width, height: 740 });
      const context = page.getByTestId("counter-identity");
      await expect(context).toBeVisible();
      await expect(context).toContainText(ar ? "رام الله" : "Ramallah");
      await expect(context).toContainText("Shop Owner");
      await expect(context).toContainText("REG-1");
      expect(await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth)).toBeTruthy();
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/context-" + locale + width + ".png" });
    }
    const dialog = page.getByRole("dialog");
    const more = page.getByRole("button", { name: ar ? "المزيد" : "More", exact: true });
    await more.click();
    await dialog.getByRole("button", { name: ar ? "تغيير الجهاز" : "Switch register" }).click();
    await expect(dialog.locator("#staff-choice")).toHaveCount(0);
    await dialog.locator("#register-choice").selectOption(second.id);
    await expect(dialog.locator("option:checked")).toContainText("Front · REG-2");
    expect(await accessibilityFailures(page)).toEqual([]);
    await dialog.getByRole("button", { name: ar ? "استخدام الجهاز" : "Use register" }).click();
    await expect(page.getByTestId("counter-identity")).toContainText("REG-2");
    await more.click();
    await dialog.getByRole("button", { name: ar ? "تغيير الموظف" : "Switch employee" }).click();
    await expect(dialog.locator("#register-choice")).toHaveCount(0);
    await dialog.locator("#staff-choice").selectOption({ label: "Rana · till2" });
    await dialog.locator("#staff-pin").fill("1111");
    await dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm" }).click();
    await expect(dialog.getByRole("alert")).toContainText(ar ? "الرمز" : "PIN");
    await dialog.locator("#staff-pin").fill("٦٢١٤");
    expect(await accessibilityFailures(page)).toEqual([]);
    await dialog.locator("#staff-pin").press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("counter-identity")).toContainText("Rana");
    await expect(page.getByTestId("counter-identity")).toContainText("REG-2");
  });
}

for (const locale of ["ar", "en"] as const) {
  test("permission changes refresh navigation and direct routes after sign-in · " + locale, async ({ page, request }) => {
    test.setTimeout(100_000);
    const ar = locale === "ar";
    const { headers, owner } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const result = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(result.ok(), await result.text()).toBeTruthy();
      return (await result.json()).data;
    };
    await post("/cash-sessions", { openingFloat: 0 });
    const credentials = { username: "ranasale", companyCode: owner.companyCode, password: "Newtestpass14" };
    const member = await post("/users", { name: "رنا", username: credentials.username, password: credentials.password, role: "cashier" });
    const login = await post("/auth/login", credentials);
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1366, height: 768 });
    await visit(page, login.token, "/pos", locale);
    const changeRole = async (role: "manager" | "cashier") => {
      const result = await request.patch(base + "/users/" + member.id, {
        headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { role, reason: role === "manager" ? "Cover the evening shift" : "Evening cover ended" },
      });
      expect(result.ok(), await result.text()).toBeTruthy();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page).toHaveURL(/\/login$/);
      for (const key of ["companyCode", "username", "password"] as const) await page.locator("#" + key).fill(credentials[key]);
      await page.locator('button[type="submit"]').click();
      await expect(page.locator(".till-products")).toBeVisible();
    };
    const routes = async (manager: boolean) => {
      await page.goto("/stock-counts");
      const main = page.getByRole("main");
      await expect(main.getByRole("heading", { name: ar ? "جرد المخزون" : "Stock Counts" })).toBeVisible();
      await expect(main.getByRole("button", { name: ar ? "جرد جديد" : "New count" })).toHaveCount(manager ? 1 : 0);
      if (ar) await page.getByRole("button", { name: "المزيد" }).click();
      const sidebar = ar ? page.getByRole("dialog") : page.locator("aside").first();
      await expect(sidebar.locator('a[href="/stock-counts"]')).toBeVisible();
      await expect(sidebar.locator('a[href="/users"], a[href="/settings"]')).toHaveCount(0);
      await expect(sidebar.locator('a[href="/reports"]')).toHaveCount(manager ? 1 : 0);
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + (manager ? "manager" : "cashier") + "-menu-" + locale + ".png" });
      for (const path of ["/users", "/settings", "/reports"]) {
        await page.goto(path);
        if (manager && path === "/reports") {
          await expect(main.getByRole("heading", { name: ar ? "تقرير المبيعات" : /Sales report/i }).first()).toBeVisible();
        } else {
          await expect(page).toHaveURL(/\/pos$/);
          await expect(page.locator(".till-products")).toBeVisible();
        }
      }
    };
    await expect(page.locator(".till-products")).toBeVisible();
    await routes(false);
    await changeRole("manager");
    await routes(true);
    await changeRole("cashier");
    await page.goto("/reports");
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.locator(".till-products")).toBeVisible();
  });
}
