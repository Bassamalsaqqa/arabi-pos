import { expect, test } from "@playwright/test";
import { shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";

  test("empty accounts offer a real next step and a way back from a search · " + locale, async ({ page, request }) => {
    const { session } = await shop(request, "blank");
    await page.setViewportSize({ width: 1366, height: 768 });
    await visit(page, session.token, "/customer-debts", locale);
    const main = page.getByRole("main");
    await expect(main.getByText(ar ? "لا يوجد عملاء للعرض" : "No customers to show")).toBeVisible();
    await expect(main.getByText(ar ? /اختر عميل/ : /Select a customer/)).toHaveCount(0);
    await expect(main.getByRole("button", { name: ar ? "عميل جديد" : "New customer" })).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 568 });
    const search = main.getByRole("searchbox");
    await search.fill("no-such-customer");
    const clear = main.getByRole("button", { name: ar ? "مسح البحث" : "Clear search" });
    await clear.press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(main.getByText(ar ? "لا يوجد عملاء للعرض" : "No customers to show")).toBeVisible();
  });

  test("the report period and export share a desktop row and fit a phone · " + locale, async ({ page, request }) => {
    const { session } = await shop(request, "blank");
    await page.setViewportSize({ width: 1366, height: 768 });
    await visit(page, session.token, "/reports", locale);
    const main = page.getByRole("main");
    const today = main.getByRole("button", { name: ar ? "اليوم" : "Today", exact: true, pressed: true });
    const download = main.getByRole("button", { name: ar ? "تصدير" : "Export", exact: true });
    await expect(download).toBeEnabled();
    const dayBox = await today.boundingBox();
    const exportBox = await download.boundingBox();
    expect(Math.abs(dayBox!.y - exportBox!.y)).toBeLessThan(8);
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(download).toBeInViewport();
    await expect(today).toBeInViewport();
    await main.getByRole("button", { name: ar ? "تحديد فترة" : "Custom", exact: true }).click();
    await expect(main.locator('input[type="date"]')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  });

  test("settings link back to the invalid field without discarding the draft · " + locale, async ({ page, request }) => {
    const { session } = await shop(request, "blank");
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/settings", locale);
    const main = page.getByRole("main");
    const name = main.getByLabel(ar ? "اسم المتجر" : "Store name", { exact: true });
    const phone = main.getByLabel(ar ? "رقم الهاتف" : "Phone", { exact: true });
    await phone.fill("0590000123");
    await name.clear();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await main.getByRole("button", { name: ar ? "الفاتورة" : "Receipt", exact: true }).click();
    await main.getByRole("alert").getByRole("button", { name: ar ? /المتجر/ : /Store/ }).press("Enter");
    await expect(name).toBeFocused();
    await expect(phone).toHaveValue("0590000123");
    await name.fill("Ramallah");
    const save = main.getByRole("button", { name: ar ? "حفظ التغييرات" : "Save changes" });
    await expect(save).toBeEnabled();
    await main.getByRole("button", { name: ar ? "الدفع والصندوق" : "Payments & drawer", exact: true }).click();
    const threshold = main.getByLabel(ar ? "حد فرق الصندوق الذي يتطلب مديراً" : "Manager approval variance threshold");
    await threshold.clear();
    await expect(save).toBeDisabled();
    await main.getByRole("button", { name: ar ? "المتجر" : "Store", exact: true }).click();
    await main.getByRole("alert").getByRole("button", { name: ar ? /الدفع/ : /Payments/ }).press("Enter");
    await expect(threshold).toBeFocused();
    await expect(threshold).toHaveValue("");
  });

  test("staff fields explain a blocked save at the relevant input · " + locale, async ({ page, request }) => {
    const { session } = await shop(request, "blank");
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/users", locale);
    const main = page.getByRole("main");
    const owner = main.getByRole("button", { name: /Shop Owner/ });
    const name = owner.getByText("Shop Owner", { exact: true });
    const username = owner.getByText(/^owner$/);
    await expect(username).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const nameBox = await name.boundingBox();
    const loginBox = await username.boundingBox();
    const start = (box: { x: number; width: number }) => ar ? box.x + box.width : box.x;
    expect(Math.abs(start(nameBox!) - start(loginBox!))).toBeLessThan(3);
    await main.getByRole("button", { name: ar ? "إضافة مستخدم" : "Add user" }).click();
    const dialog = page.getByRole("dialog");
    const password = dialog.getByLabel(ar ? "كلمة المرور" : "Password", { exact: true });
    await password.fill("abc");
    await expect(password).toHaveAttribute("aria-invalid", "true");
    await expect(password).toHaveAccessibleDescription(/6/);
    await password.fill("abcdefg");
    await expect(password).toHaveAttribute("aria-invalid", "false");
    const pin = dialog.locator('input[inputmode="numeric"]');
    await pin.fill("١٢");
    await expect(pin).toHaveAccessibleDescription(/4.*6/);
    await expect(dialog.getByRole("combobox")).toHaveAccessibleDescription(ar ? /الكاشير/ : /cashier/);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
}
