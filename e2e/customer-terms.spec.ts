import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function counter(request: APIRequestContext) {
  const { headers, owner } = await shop(request, "blank");
  async function post(path: string, data: object) {
    const result = await request.post(base + path, {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data,
    });
    expect(result.ok(), path).toBeTruthy();
    return (await result.json()).data;
  }
  async function employee(role: "cashier" | "manager") {
    const credentials = { username: role, password: "Test-" + crypto.randomUUID() };
    await post("/users", { ...credentials, name: role, role });
    const session = await post("/auth/login", { ...credentials, companyCode: owner.companyCode });
    expect(session.user.role).toBe(role);
    return session.token;
  }
  await post("/cash-sessions", { openingFloat: 0 });
  await post("/products", { name: "Milk", nameAr: "حليب", price: 9, unit: "piece",
    trackStock: true, active: true, stockQty: 10 });
  return { cashier: await employee("cashier"), manager: await employee("manager") };
}

for (const locale of ["ar", "en"] as const) {
  test("cashier contact edits preserve manager credit terms and collections · " + locale, async ({ page, browser, request }) => {
    const ar = locale === "ar";
    const staff = await counter(request);
    const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });
    const edit = ar ? "تعديل" : "Edit";
    const save = ar ? "حفظ" : "Save";
    const opening = ar ? "رصيد دين افتتاحي" : "Opening debt";
    const limit = ar ? "حد الائتمان" : "Credit limit";
    const terms = ar ? "مهلة السداد" : "Payment terms";
    const dialog = page.getByRole("dialog");
    const contactOnly = async () => {
      await expect(dialog.getByLabel(limit, { exact: true })).toHaveCount(0);
      await expect(dialog.getByLabel(terms, { exact: true })).toHaveCount(0);
    };
    if (ar) await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, staff.cashier, "/customer-debts", locale);
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    await button(page, ar ? "عميل جديد" : "New customer").click();
    await expect(dialog.getByText(ar ? "يمكن للمدير أو المالك السماح بالبيع الآجل بعد حفظ العميل."
      : "A manager or owner can enable credit after you save this customer.")).toBeVisible();
    await contactOnly();
    await dialog.getByLabel(ar ? "الاسم" : "Name", { exact: true }).fill("Aya");
    await button(page, save).click();
    await expect(page.getByRole("heading", { name: "Aya" })).toBeVisible();
    await expect(button(page, opening)).toHaveCount(0);

    // Keep the original zero-limit form open while a manager authorizes credit on another device.
    await button(page, edit).click();
    await dialog.getByLabel(ar ? "رقم الهاتف" : "Phone").fill(ar ? "٠٥٩٠٠٠٠١٢٣" : "0590000123");
    await contactOnly();
    const manager = await browser.newPage();
    try {
      await visit(manager, staff.manager, page.url(), locale);
      await button(manager, edit).click();
      const form = manager.getByRole("dialog");
      const credit = form.getByLabel(limit, { exact: true });
      const days = form.getByLabel(terms, { exact: true });
      await expect(credit).toHaveValue("0.00");
      await expect(days).toHaveValue("0");
      await credit.fill(ar ? "١٠٫" : "10.");
      await expect(credit).toHaveValue("10.");
      await credit.fill(ar ? "١٠٫٢٥" : "10.25");
      await days.fill(ar ? "٣٦٦" : "366");
      await expect(days).toHaveAttribute("aria-invalid", "true");
      await expect(days).toHaveAccessibleDescription(/0.*365/);
      await expect(button(manager, save)).toBeDisabled();
      await credit.fill("10.255");
      const summary = form.locator("summary");
      await summary.press("Enter");
      await expect(days).toBeHidden();
      await expect(summary.getByText(/0.*365/)).toBeVisible();
      await expect(summary.getByText(/100\.00/)).toBeVisible();
      await expect(button(manager, save)).toBeDisabled();
      await summary.press("Space");
      await expect(days).toHaveValue("366");
      await expect(credit).toHaveValue("10.255");
      await credit.fill(ar ? "١٠٫٢٥" : "10.25");
      await days.fill(ar ? "١٤" : "14");
      await expect(days).toHaveAttribute("aria-invalid", "false");
      await button(manager, save).click();
      await button(manager, opening).click();
      await form.locator("#account-amount").fill("5");
      await form.getByLabel(ar ? "مرجع الدين" : "Debt reference").fill("Opening sheet 3");
      await button(manager, save).click();
      await expect(form.locator("[data-receipt]")).toContainText("OB-");
    } finally { await manager.close(); }

    const patched = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().includes("/customers/"));
    await button(page, save).click();
    const response = await patched;
    expect(response.request().postDataJSON()).not.toHaveProperty("creditLimit");
    expect(response.request().postDataJSON()).not.toHaveProperty("paymentTermsDays");
    expect((await response.json()).data).toMatchObject({ phone: "0590000123", creditLimit: 10.25, paymentTermsDays: 14 });
    await button(page, ar ? "تسجيل سداد" : "Record payment").click();
    await dialog.locator("#account-amount").fill(ar ? "٢" : "2");
    await button(page, ar ? "تأكيد" : "Confirm").click();
    await expect(dialog.locator("[data-receipt]")).toContainText("CP-");
    await dialog.locator("[data-popup-close]").click();
    await expect(page.getByRole("button", { name: /CP-/ })).toBeVisible();
    await expect(button(page, ar ? "عكس الدفعة" : "Reverse payment")).toHaveCount(0);
    const details = page.locator("details").filter({ hasText: terms });
    await details.locator("summary").click();
    await expect(details.getByText(ar ? "14 يوم" : "14 days", { exact: true })).toBeVisible();
    await expect(details.getByText(/10\.25/)).toBeVisible();
    await expect(details.getByText(/7\.25/)).toBeVisible();

    await page.goto("/pos");
    await page.getByRole("button", { name: ar ? /^حليب / : /^Milk / }).click();
    if (ar) await page.getByTestId("show-ticket").click();
    await button(page, ar ? "طرق أخرى" : "Other methods").click();
    await button(page, ar ? "آجل" : "On account").click();
    await dialog.getByRole("button", { name: /0590000123/ }).click();
    await expect(dialog.getByText(ar ? "المتاح للآجل" : "Credit available")).toContainText("7.25");
    const record = dialog.getByRole("button", { name: ar ? /سجّل عالحساب/ : /Add to account/ });
    await dialog.locator("#split-amount").fill(ar ? "٧٫٢٦" : "7.26");
    await expect(dialog.getByRole("alert")).toContainText(ar ? "الرصيد المتاح" : "credit limit");
    await expect(record).toBeDisabled();
    await dialog.locator("#split-amount").fill(ar ? "٧٫٢٥" : "7.25");
    await expect(record).toBeEnabled();
  });
}
