import { expect, test, type APIRequestContext } from "@playwright/test";
import { admin, base, visit } from "./shop";
import { prepare } from "./till";

async function billing(request: APIRequestContext, tenant: string) {
  const headers = await admin(request);
  const current = async () => {
    const response = await request.get(base + "/admin/tenants/" + tenant + "/subscription", { headers });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).data;
  };
  return async (operation: "pause" | "resume" | "due") => {
    const terms = await current();
    const edit = operation === "due";
    const res = await request.fetch(base + "/admin/subscriptions/" + terms.id + (edit ? "" : "/" + operation), {
      method: edit ? "PATCH" : "POST", headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { revision: terms.revision, reason: "Test access", ...(edit ? { billingStatus: "due" } : {}) },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
}

for (const locale of ["ar", "en"] as const) {
  test("subscription warning, pause and renewal retain receipt history and close actions · " + locale, async ({ page, request }) => {
    const { session, stats } = await prepare(request, page);
    const change = await billing(request, session.tenant.id);
    await page.locator("#cash-received").fill("10.00");
    await page.locator(".pos-action-primary").click();
    await expect(page.locator("[data-receipt]")).toBeVisible();
    await page.keyboard.press("Escape");
    await change("due");
    if (locale === "ar") await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, session.token, "/pos", locale);
    const notice = page.getByTestId("access-notice");
    await expect(notice).toContainText(locale === "ar" ? "دفعة الاشتراك" : "Subscription payment");
    await expect(page.locator(".till-products")).toBeVisible();
    await change("pause");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(notice).toContainText(locale === "ar" ? "متوقف" : "paused");
    await expect(page.locator("#cash-received")).toHaveCount(0);
    await expect(page.locator(".pos-action-primary")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/pause-" + locale + ".png" });
    await page.getByTestId("paused-receipts").click();
    await expect(page.getByText("R-000001").first()).toBeVisible();
    await page.goto("/cash-sessions");
    await expect(page.getByRole("button", { name: locale === "ar" ? "إغلاق الجلسة" : "Close session", exact: true })).toBeEnabled();
    await expect(page.getByTestId("cash-movement")).toHaveCount(0);
    await change("resume");
    await notice.getByRole("button").click();
    await expect(notice).toContainText(locale === "ar" ? "دفعة الاشتراك" : "Subscription payment");
    await expect(page.getByTestId("cash-movement")).toBeVisible();
    expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3, totalSales: 3 });
  });
}

test("a pause between counted cash and receipt needs exact supervisor settlement after reload", async ({ page, request }) => {
  const { session, post, stats } = await prepare(request, page);
  await post("/users", { role: "manager", name: "Rana", username: "rana", password: "test-pass-123", pin: "0043" });
  const change = await billing(request, session.tenant.id);
  await page.locator("#cash-received").fill("10.00");
  await change("pause");
  const rejected = page.waitForResponse(response => response.url().endsWith("/api/v1/orders") && response.request().method() === "POST");
  await page.locator(".pos-action-primary").click();
  expect((await rejected).status()).toBe(409);
  const review = page.getByRole("button", { name: "Verify recorded payment" });
  await expect(review).toBeEnabled();
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  await page.reload();
  await expect(review).toBeEnabled();
  await review.click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toContainText("10.00");
  await expect(dialog).toContainText("7.00");
  await dialog.locator("#approval-pin").fill("٠٠٤٣");
  const approve = dialog.getByTestId("approve-verified");
  await expect(approve).toBeDisabled();
  await dialog.locator("#settlement-reason").fill("I checked the counted tender and change");
  await expect(approve).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await approve.click();
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("access-notice")).toContainText("paused");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3, totalSales: 3 });
  const stock = await request.get(base + "/products?active=all", { headers: { Authorization: "Bearer " + session.token } });
  const water = (await stock.json()).data.find((row: { name: string }) => row.name === "Still water");
  expect(Number(water.stockQty)).toBe(0);
});

test("a signed-in owner without a PIN can verify money accepted before submission", async ({ page, request }) => {
  const { session, owner, stats } = await prepare(request, page);
  const change = await billing(request, session.tenant.id);
  await page.locator("#cash-received").fill("10.00");
  await change("pause");
  await page.reload();
  await page.getByRole("button", { name: "Review received money" }).click();
  await page.getByRole("button", { name: "Verify recorded payment" }).click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toContainText("your own password");
  await dialog.locator("#settlement-reason").fill("Counted 10, change 7");
  await dialog.locator("#approval-pin").fill(owner.password);
  await dialog.getByRole("checkbox").check();
  await dialog.getByTestId("approve-verified").click();
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
});

test("a partial card tender can be reconciled during pause without taking the balance", async ({ page, request }) => {
  const { session, stats } = await prepare(request, page);
  const change = await billing(request, session.tenant.id);
  await page.getByRole("button", { name: "Other methods" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#split-amount").fill("1.05");
  await dialog.getByLabel(/Terminal reference/).fill("fixture-150");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await change("pause");
  await page.reload();
  await expect(page.getByTestId("access-notice")).toContainText("paused");
  await expect(page.getByRole("button", { name: "Review received money" })).toHaveCount(0);
  await expect(page.locator("#cash-received")).toHaveCount(0);
  await page.goto("/cash-sessions");
  const close = page.getByRole("button", { name: "Close session", exact: true });
  await expect(close).toBeDisabled();
  await page.getByRole("button", { name: "Review tickets on this device" }).click();
  await expect(dialog).toContainText("1.05");
  await expect(dialog).toContainText("fixture-150");
  await dialog.getByRole("textbox").fill("I verified the return on the terminal");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Save review" }).click();
  await expect(close).toBeEnabled();
  await page.goto("/pos");
  await expect(page.getByTestId("paused-receipts")).toBeVisible();
  await expect(page.getByText(/Review received money/)).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});
