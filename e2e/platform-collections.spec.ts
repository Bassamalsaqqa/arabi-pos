import { expect, test } from "@playwright/test";
import { addDays } from "../src/utils/storeTime";
import { platformText } from "../src/i18n/platform";
import { capture, platform } from "./platform";
import { base, shop } from "./shop";

test("company open balance and dashboard collections lead to their source invoices on a 320px phone", async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const { tenant, headers } = await shop(request, "blank");
  const { get, change } = await platform(page, request, "", "ar");
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const { asOf } = await get("/overview");
  const bill = { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision, billingInterval: sub.billingInterval,
    rate: sub.rate, amount: 99, currency: "ILS", periodStart: sub.periodStart, periodEnd: sub.periodEnd, dueDate: asOf };
  const returned = await change("/invoices", bill);
  const payment = { amount: 99, paymentMethod: "cash", paymentReference: "C-1", paidAt: asOf, revision: 1 };
  await change("/invoices/" + returned.id + "/pay", payment);
  await change("/invoices/" + returned.id + "/refund", {
    amount: 99, paymentMethod: "cash", paymentReference: "R-1", refundedAt: asOf, revision: 2, confirmed: true, reason: "Cancelled",
  });
  const open = await change("/invoices", { ...bill, amount: 49, overrideReason: "Agreed discount" });
  const future = await change("/invoices", { ...bill, periodStart: sub.periodEnd, periodEnd: addDays(sub.periodEnd, 30),
    overrideReason: "Agreed period", dueDate: addDays(asOf, 7) });
  const denied = await request.get(base + "/admin/collections?tenantId=" + tenant.id, { headers });
  expect(denied.status()).toBe(403);
  await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=invoices");
  const balance = page.getByTestId("company-balance");
  await expect(balance.getByRole("button", { name: /إجمالي غير المدفوع/ })).toContainText("148.00");
  await page.getByRole("searchbox").fill(returned.invoiceNumber);
  await balance.getByRole("button", { name: /إجمالي غير المدفوع/ }).click();
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(page.getByText(returned.invoiceNumber)).toHaveCount(0);
  await expect(page.getByText(open.invoiceNumber)).toBeVisible();
  await expect(page.getByText(future.invoiceNumber)).toBeVisible();
  await capture(page, "company-open-ar-320");
  await page.getByText(open.invoiceNumber, { exact: true }).click();
  await page.getByTestId("bill-details").getByRole("link", { name: tenant.nameAr, exact: true }).first().click();
  await expect(page.getByRole("combobox", { name: platformText.invoiceState[0] })).toHaveValue("open");
  await expect(page.getByText(returned.invoiceNumber)).toHaveCount(0);
  const broadReads: string[] = [];
  page.on("request", req => {
    const url = new URL(req.url());
    if (/\/api\/v1\/admin\/(tenants|invoices)$/.test(url.pathname) && !url.search) broadReads.push(url.pathname);
  });
  await page.getByRole("link", { name: platformText.statement[0], exact: true }).click();
  const net = page.getByTestId("statement-net");
  const rows = page.getByTestId("collection-rows");
  await expect(net).toContainText("0.00");
  await expect(rows.getByRole("listitem")).toHaveCount(2);
  await expect(rows).toContainText(platformText.eventRefund[0]);
  await expect(rows.getByRole("listitem").filter({ hasText: platformText.eventRefund[0] }).locator(".num")).toContainText("-");
  await expect(rows).toContainText(platformText.eventPay[0]);
  await capture(page, "company-statement-ar-320");
  await page.getByRole("button", { name: "English" }).click();
  await expect(rows).toContainText(platformText.eventRefund[1]);
  await capture(page, "company-statement-en-320");
  const priorDay = addDays(asOf, -1);
  await page.locator("#statement-from").fill(addDays(asOf, -31));
  await expect(page.getByText(platformText.statementRange[1])).toBeVisible();
  await expect(page.getByRole("button", { name: platformText.statementApply[1] })).toBeDisabled();
  await page.locator("#statement-from").fill(priorDay);
  await page.locator("#statement-to").fill(priorDay);
  await page.getByRole("button", { name: platformText.statementApply[1] }).click();
  await expect(page.getByText(platformText.statementEmpty[1])).toBeVisible();
  await page.locator("#statement-to").fill(asOf);
  await page.getByRole("button", { name: platformText.statementApply[1] }).click();
  await expect(rows.getByRole("listitem")).toHaveCount(2);
  expect(broadReads).toEqual([]);
  await rows.getByRole("link", { name: new RegExp(returned.invoiceNumber) }).first().click();
  const history = page.getByTestId("bill-history");
  await expect(history).toContainText("R-1");
  await expect(history.getByRole("listitem").filter({ hasText: platformText.eventRefund[1] }).locator(".num")).toContainText("-");
  await page.getByRole("link", { name: platformText.statement[1], exact: true }).click();
  await expect(page.locator("#statement-from")).toHaveValue(priorDay);
  await expect(rows.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("main").getByRole("link", { name: platformText.invoices[1], exact: true }).click();
  await expect(balance).toBeVisible();
  expect(new URL(page.url()).searchParams.get("tenant")).toBe(tenant.id);
  expect(new URL(page.url()).searchParams.get("tab")).toBe("invoices");
  await page.goto("/admin");
  const tile = page.getByTestId("collected");
  const value = await tile.innerText();
  broadReads.length = 0;
  await tile.click();
  await expect(net).toHaveText(value);
  await expect(page.getByRole("heading", { name: platformText.statement[1] })).toBeVisible();
  await expect(page.locator("#statement-to")).toHaveValue(asOf);
  expect(broadReads).toEqual([]);
});

for (const scenario of ["new entries", "midnight", "expired cursor"] as const) {
  test("statement refresh starts over after " + scenario, async ({ page, request }) => {
    await platform(page, request, "");
    let changed = false;
    const requests: URLSearchParams[] = [];
    const first = { from: "2028-01-01", to: "2028-01-31", asOf: "2028-01-31", currency: "ILS", timezone: "Asia/Hebron",
      company: null, count: 2, collected: 0 };
    const row = { id: "refund", kind: "refund", date: first.to, recordedAt: "2028-01-31T12:00:00Z", method: "cash",
      amount: -99, invoiceId: "bill", invoiceNumber: "B-1", tenantId: "shop", name: "Shop" };
    await page.route("**/api/v1/admin/collections*", async route => {
      const params = new URL(route.request().url()).searchParams;
      requests.push(params);
      if (params.has("before")) {
        changed = true;
        if (scenario === "expired cursor") return route.fulfill({ status: 422, json: {
          error: { code: "validation_error", message: "Invalid cursor", fields: { before: ["Invalid cursor"] } },
        } });
        const update = scenario === "midnight" ? { asOf: "2028-02-01" } : { count: 4 };
        return route.fulfill({ json: { data: { ...first, ...update, nextCursor: null,
          rows: [{ ...row, id: "payment", kind: "payment", amount: 99 }] } } });
      }
      const data = changed
        ? { ...first, asOf: "2028-02-01", from: "2028-02-01", to: "2028-02-01", count: 0, rows: [], nextCursor: null }
        : { ...first, rows: [row], nextCursor: "first-page" };
      await route.fulfill({ json: { data } });
    });
    await page.goto("/admin/invoices?view=collections");
    await page.getByRole("button", { name: platformText.more[1], exact: true }).click();
    await expect(page.getByText(platformText.statementChanged[1])).toBeVisible();
    await expect(page.getByTestId("statement-net")).toHaveCount(0);
    await expect(page.getByTestId("collection-rows")).toHaveCount(0);
    expect(Object.fromEntries(requests[1])).toEqual({ from: first.from, to: first.to, before: "first-page" });
    await page.getByRole("button", { name: platformText.refresh[1], exact: true }).click();
    await expect(page.getByText(platformText.statementEmpty[1])).toBeVisible();
    await expect(page.locator("#statement-from")).toHaveValue("2028-02-01");
    expect(Object.fromEntries(requests[2])).toEqual({});
  });
}
