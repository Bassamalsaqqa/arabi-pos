import { expect, test, type APIRequestContext } from "@playwright/test";

const apiBase = "http://127.0.0.1:8001/api/v1";

async function merchantSetup(request: APIRequestContext) {
  const login = await request.post(`${apiBase}/auth/login`, {
    data: { companyCode: "demo-shop", username: "owner", password: "owner123" },
  });
  expect(login.ok()).toBeTruthy();
  const token = (await login.json()).data.token as string;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const current = await request.get(`${apiBase}/cash-sessions/current`, { headers });
  if ((await current.json()).data === null) {
    const opened = await request.post(`${apiBase}/cash-sessions`, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 100 } });
    expect(opened.ok()).toBeTruthy();
  }
  const productsResponse = await request.get(`${apiBase}/products?active=active`, { headers });
  const products = (await productsResponse.json()).data as Array<{ name: string; modifierGroupIds: string[] }>;
  const product = products.find((item) => item.modifierGroupIds.length === 0);
  expect(product).toBeTruthy();
  return product!;
}

test("merchant completes a cash sale against Laravel", async ({ page, request }) => {
  const product = await merchantSetup(request);
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.getByRole("button", { name: new RegExp("^" + product.name + " ") }).click();
  await page.getByRole("button", { name: "Exact amount" }).click();
  await expect(page.getByRole("button", { name: "Complete sale" })).toBeEnabled();
  await page.getByRole("button", { name: "Complete sale" }).click();
  await expect(page.getByText("Sale completed")).toBeVisible();
});

test("owner completes a sale with a controlled percentage discount", async ({ page, request }) => {
  const product = await merchantSetup(request);
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);

  await page.getByRole("button", { name: new RegExp("^" + product.name + " ") }).click();
  await page.getByRole("button", { name: "Discount", exact: true }).last().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").nth(0).click();
  await page.getByRole("option", { name: "Percentage" }).click();
  await dialog.locator("#controlled-discount-value").fill("10");
  await dialog.getByRole("button", { name: "Apply discount" }).click();
  await page.getByRole("button", { name: "Exact amount" }).click();
  await page.getByRole("button", { name: "Complete sale" }).click();
  await expect(page.getByText("Sale completed")).toBeVisible();
});

test("held ticket survives reload and resumes from Laravel", async ({ page, request }) => {
  const product = await merchantSetup(request);
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);

  await page.getByRole("button", { name: new RegExp("^" + product.name + " ") }).click();
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await expect(page.getByText("Ticket held")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: /Resume/ }).first().click();
  await expect(page.getByRole("dialog")).toContainText("Held ticket");
  await page.getByRole("dialog").getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText("Ticket resumed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Complete sale" })).toBeDisabled();
});

test("locale controls document and authenticated sidebar direction", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "ar"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/pos$/);

  const sidebar = page.getByRole("complementary");
  await expect(sidebar).toHaveAccessibleName("قائمة المتجر");
  await expect(sidebar).toBeVisible();
  await expect.poll(async () => {
    const box = await sidebar.boundingBox();
    const layoutWidth = await page.evaluate(() => document.documentElement.clientWidth);
    return box ? Math.round(layoutWidth - box.x - box.width) : -1;
  }).toBeGreaterThanOrEqual(0);
  const rtlBox = await sidebar.boundingBox();
  const layoutWidth = await page.evaluate(() => document.documentElement.clientWidth);
  expect(rtlBox ? layoutWidth - rtlBox.x - rtlBox.width : Number.POSITIVE_INFINITY).toBeLessThanOrEqual(20);

  await page.getByRole("button", { name: "English" }).click();
  await expect(sidebar).toHaveAccessibleName("Sidebar");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect.poll(async () => Math.round((await sidebar.boundingBox())?.x ?? -1)).toBe(0);
});

test("owner can preview, persist, and restore manual theme colors", async ({ page }) => {
  test.setTimeout(110_000);
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.goto("/settings");

  const themeSection = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Theme customization" }),
  });
  const primary = themeSection.getByRole("textbox", { name: "Primary color hex" });
  const sidebarHex = themeSection.getByRole("textbox", { name: "Sidebar background hex" });
  const sidebarPicker = themeSection.locator('input[type="color"][aria-label="Sidebar background"]');
  const originalPrimary = await primary.inputValue();
  const originalSidebar = await sidebarHex.inputValue();
  const timezone = page.getByRole("combobox", { name: "Business timezone" });
  const originalTimezoneText = await timezone.innerText();
  const originalTimezone = ["Asia/Hebron", "Asia/Amman", "Asia/Jerusalem", "Asia/Riyadh", "Asia/Dubai", "Africa/Cairo", "UTC"]
    .find((value) => originalTimezoneText.includes(value)) ?? "Asia/Hebron";

  try {
    await primary.fill("#123456");
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim())).toBe("210 65% 20%");
    await sidebarPicker.fill("#102030");
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sidebar-background").trim())).toBe("210 50% 13%");
    await timezone.click();
    await page.getByRole("option", { name: /UTC/ }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Settings saved")).toBeVisible();
    await page.reload();
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim())).toBe("210 65% 20%");
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sidebar-background").trim())).toBe("210 50% 13%");
    await expect(page.getByRole("combobox", { name: "Business timezone" })).toContainText("UTC");
  } finally {
    await themeSection.getByRole("textbox", { name: "Primary color hex" }).fill(originalPrimary);
    await themeSection.getByRole("textbox", { name: "Sidebar background hex" }).fill(originalSidebar);
    await page.getByRole("combobox", { name: "Business timezone" }).click();
    await page.getByRole("option", { name: new RegExp(originalTimezone.replace("/", "\\/")) }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
  }
});

test("key merchant surfaces fit phone and tablet widths in Arabic and English", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);

  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const locale of ["ar", "en"] as const) {
      await page.evaluate((nextLocale) => localStorage.setItem("pos.locale", nextLocale), locale);
      for (const route of ["/", "/pos", "/settings"]) {
        await page.goto(route);
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
        await expect(page.locator("main").first(), "Ready at " + route).toBeVisible({ timeout: 12_000 });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
  }
});

test("platform admin reads persisted plans", async ({ page, request }) => {
  const apiLogin = await request.post(`${apiBase}/admin/auth/login`, {
    data: { email: "admin@palsync.test", password: "admin123" },
  });
  expect(apiLogin.ok()).toBeTruthy();
  await page.goto("/admin/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#email").fill("admin@palsync.test");
  await page.locator("#password").fill("admin123");
  const loginResponse = page.waitForResponse((response) => response.url().endsWith("/api/v1/admin/auth/login"));
  await page.getByRole("button", { name: "Sign in" }).click();
  expect((await loginResponse).ok()).toBeTruthy();
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/admin/plans");
  await expect(page.getByText("Trial", { exact: true })).toBeVisible();
  await expect(page.getByText("Basic", { exact: true })).toBeVisible();
  await expect(page.getByText("Pro", { exact: true })).toBeVisible();
});

test("owner sees enforced role capabilities and manages a register", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.goto("/users");

  const capabilityResponse = page.waitForResponse((response) => response.url().endsWith("/api/v1/role-capabilities"));
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Permissions", exact: true }).click();
  expect((await capabilityResponse).ok()).toBeTruthy();
  await expect(main.getByText("Manage users", { exact: true })).toBeVisible();

  await main.getByRole("button", { name: "Registers", exact: true }).click();
  await main.getByRole("button", { name: "Add register" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Register name").fill("Pilot register");
  await dialog.getByLabel("Register code").fill("PILOT-REG");
  await dialog.getByRole("button", { name: "Save" }).click();
  const registerItem = main.getByRole("listitem").filter({ hasText: "PILOT-REG" });
  await expect(registerItem).toContainText("Pilot register");
  await registerItem.getByRole("button", { name: /Edit register.*Pilot register/ }).click();
  await dialog.getByLabel("Register name").fill("Pilot register renamed");
  await dialog.getByRole("switch").click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toContainText("Pilot register renamed");
  await expect(dialog).toContainText("Sales on this register will stop");
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(registerItem).toContainText("Pilot register renamed");
  await expect(registerItem).toContainText("Inactive");
});

test("owner can render every merchant feature route without runtime or server errors", async ({ page }) => {
  test.setTimeout(110_000);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(`page: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()}: ${response.url()}`);
  });

  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);

  const routes = [
    "/", "/pos", "/orders", "/categories", "/products", "/modifiers",
    "/cash-sessions", "/reports", "/expenses", "/supplier-bills",
    "/customer-debts", "/stock-counts", "/purchase-orders", "/inventory-transfers", "/settings", "/users",
  ];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator("main").first(), "Ready at " + route).toBeVisible({ timeout: 12_000 });
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }

  expect(failures).toEqual([]);
});

test("platform admin can render every administration route without runtime or server errors", async ({ page }) => {
  test.setTimeout(90_000);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(`page: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()}: ${response.url()}`);
  });

  await page.goto("/admin/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#email").fill("admin@palsync.test");
  await page.locator("#password").fill("admin123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);

  for (const route of ["/admin", "/admin/tenants", "/admin/plans", "/admin/subscriptions", "/admin/invoices", "/admin/audit", "/admin/settings"]) {
    await page.goto(route);
    await expect(page.locator("main").first(), "Ready at " + route).toBeVisible({ timeout: 12_000 });
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }

  expect(failures).toEqual([]);
});

test("register selection and PIN switch rotate the active cashier session", async ({ page, request }) => {
  const login = await request.post(`${apiBase}/auth/login`, {
    data: { companyCode: "demo-shop", username: "owner", password: "owner123" },
  });
  expect(login.ok()).toBeTruthy();
  const token = (await login.json()).data.token as string;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const current = await request.get(apiBase + "/cash-sessions/current", { headers });
  if (!(await current.json()).data) {
    const open = await request.post(apiBase + "/cash-sessions", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 } });
    expect(open.ok()).toBeTruthy();
  }
  const suffix = Date.now().toString().slice(-6);
  const createdUser = await request.post(`${apiBase}/users`, {
    headers,
    data: {
      name: "Shift Cashier",
      username: `shift-${suffix}`,
      password: "cashier123",
      role: "cashier",
      pin: "2468",
    },
  });
  expect(createdUser.ok()).toBeTruthy();
  const register = await request.post(`${apiBase}/registers`, {
    headers,
    data: { name: "Front Counter", code: `POS-${suffix}` },
  });
  expect(register.ok()).toBeTruthy();

  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
  await page.reload();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#username").fill("owner");
  await page.locator("#password").fill("owner123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/pos$/);

  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Front Counter");
  await dialog.getByRole("button", { name: "Use register" }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByTitle("Switch employee").click();
  await expect(dialog.getByRole("combobox")).toHaveCount(1);
  await expect(dialog.locator("#register-choice")).toHaveCount(0);
  await dialog.locator("#staff-choice").selectOption({ label: await dialog.locator("option").filter({ hasText: "Shift Cashier" }).innerText() });
  await dialog.locator("#staff-pin").fill("2468-");
  await expect(dialog.getByRole("button", { name: "Confirm" })).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("4 to 6");
  await dialog.locator("#staff-pin").fill("1234567");
  await expect(dialog.getByRole("button", { name: "Confirm" })).toBeDisabled();
  await dialog.locator("#staff-pin").fill("٢٤٦٨");
  await dialog.getByRole("button", { name: "Confirm" }).click();

  await expect(page.getByText("Register session updated")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toContainText("Shift Cashier");
});
