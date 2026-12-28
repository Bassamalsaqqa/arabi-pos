import { anniversary } from "../src/utils/billing";
import { expect, test, type Page } from "@playwright/test";
import { capture, platform } from "./platform";
import { shop } from "./shop";
import { accessibilityFailures } from "./accessibility";
import { openFixture } from "./fixture";
import { addDays } from "../src/utils/storeTime";

const form = (page: Page) => page.getByTestId("issue-bill");
const issue = (page: Page) => page.getByTestId("confirm-issue");
const details = (page: Page) => page.getByTestId("bill-details");
const confirm = (page: Page) => page.getByTestId("confirm-entry");

async function lostReply(page: Page, path: string) {
  const keys: string[] = [];
  const pattern = "**/api/v1/admin/" + path;
  await page.route(pattern, async route => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length > 1) return route.continue();
    const saved = await route.fetch();
    expect(saved.ok(), await saved.text()).toBe(true);
    await route.fulfill({ status: 502, json: { error: { code: "bad_gateway" } } });
  });
  return keys;
}

function expectRetry(keys: string[]) {
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
}

test("switching companies discards an override and uses the confirmed rate, service dates and separate due date", async ({ page, request }) => {
  const { tenant: basic } = await shop(request, "blank", "basic");
  const { tenant } = await shop(request, "blank", "pro");
  const { get } = await platform(page, request, "/invoices?new=1&tenant=" + basic.id);
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const amount = page.locator("#billAmount");
  await expect(amount).toHaveValue("49.00", { timeout: 3400 });
  await amount.fill("٣٢٫٥٠");
  await page.locator("#overrideReason").fill("Basic policy adjustment");
  await page.locator("#billNote").fill("Only on the Basic shop");
  await page.locator("#billCompany").selectOption(tenant.id);
  await expect(amount).toHaveValue("99.00");
  await expect(page.locator("#billNote")).toHaveValue("");
  await expect(page.locator("#overrideReason")).toHaveCount(0);
  await expect(page.locator("#serviceStart")).toHaveValue(sub.periodStart);
  await expect(page.locator("#serviceEnd")).toHaveValue(sub.periodEnd);
  await expect(page.locator("#dueDate")).toHaveValue("");
  await expect(issue(page)).toBeDisabled();
  await page.locator("#dueDate").fill((await get("/overview")).asOf);
  await page.locator("#serviceEnd").fill(sub.periodStart);
  await expect(issue(page)).toBeDisabled();
  await page.locator("#serviceEnd").fill(sub.periodEnd);
  await amount.fill("99.001");
  await expect(issue(page)).toBeDisabled();
  await amount.fill("99.00");
  await capture(page, "invoice-issue-en");
  const attempts = await lostReply(page, "invoices");
  await issue(page).click();
  await expect(form(page).getByRole("alert")).toBeVisible();
  await expect(amount).toBeDisabled();
  await expect(page.locator("#billCompany")).toBeDisabled();
  await issue(page).click();
  await expect(details(page)).toContainText("99.00");
  expectRetry(attempts);
  const list = await get("/invoices?tenantId=" + tenant.id);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ amount: 99, rate: 99, status: "issued", termsVersion: sub.revision, subscriptionId: sub.id });
  expect(await get("/invoices?tenantId=" + basic.id)).toHaveLength(0);
});

test("an annual bill shows its snapshot and supports payment, correction and actual refund with reconciled events", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { change, get } = await platform(page, request, "/invoices", "ar");
  const plan = await get("/plans/plan_pro");
  const code = "annual-" + crypto.randomUUID().slice(0, 8);
  const { tenant } = await change("/tenants", { name: "صيدلية القمر", companyCode: code, ownerName: "نجوى", ownerEmail: code + "@example.test",
    ownerUsername: "owner", ownerPassword: "test-secret-4632", plan: "pro", status: "active", branchName: "القدس",
    billingInterval: "yearly", rate: plan.yearlyPrice, planRevision: plan.revision });
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const previous = await get("/overview");
  await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=invoices");
  await page.getByRole("link", { name: "إصدار فاتورة" }).click({ timeout: 3400 });
  await expect(page.locator("#billAmount")).toHaveValue(plan.yearlyPrice.toFixed(2));
  await expect(page.locator("#serviceEnd")).toHaveValue(sub.periodEnd);
  await page.locator("#dueDate").fill(previous.asOf);
  await capture(page, "invoice-issue-ar");
  await issue(page).click();
  await expect(details(page)).toContainText(tenant.name);
  const current = (await get("/invoices?tenantId=" + tenant.id))[0];
  const read = () => get("/invoices/" + current.id);
  expect(await read()).toMatchObject({ billingInterval: "yearly", rate: 990, amount: 990, status: "issued" });
  expect((await get("/overview")).issued - previous.issued).toBeCloseTo(990);
  const attempts = await lostReply(page, "invoices/*/pay");
  await page.getByTestId("bill-pay").click();
  await expect(page.getByTestId("entry-form")).toContainText("بالكامل");
  await page.locator('#entryMethod input[value="bank"]').check();
  await page.locator("#entryDate").fill(previous.asOf);
  await expect(confirm(page)).toBeDisabled();
  await page.locator("#entryReference").fill("bank-54632");
  await page.locator("#entryConfirmed").check();
  await capture(page, "invoice-pay-ar");
  await confirm(page).click();
  await expect(page.getByTestId("entry-form").getByRole("alert")).toBeVisible();
  await confirm(page).click();
  await expect(page.getByTestId("bill-reverse-payment")).toBeVisible();
  expectRetry(attempts);
  expect((await get("/overview")).collected - previous.collected).toBeCloseTo(990);
  await page.getByTestId("bill-reverse-payment").click();
  await expect(confirm(page)).toBeDisabled();
  await page.locator("#entryReason").fill("رقم الحوالة غير صحيح");
  await confirm(page).click();
  await expect(page.getByTestId("bill-pay")).toBeVisible();
  expect((await get("/overview")).collected).toBeCloseTo(previous.collected);
  await page.getByTestId("bill-pay").click();
  await page.locator('#entryMethod input[value="cash"]').check();
  await page.locator("#entryReference").fill("receipt-15");
  await page.locator("#entryConfirmed").check();
  await confirm(page).click();
  await page.getByTestId("bill-refund").click();
  await page.locator('#entryMethod input[value="cash"]').check();
  await page.locator("#entryReference").fill("return-15");
  await page.locator("#entryReason").fill("إعادة المبلغ بعد إلغاء الطلب");
  await expect(confirm(page)).toBeDisabled();
  await page.locator("#entryConfirmed").check();
  await confirm(page).click();
  await expect(page.getByTestId("bill-refund")).toHaveCount(0);
  await expect(page.getByTestId("bill-history")).toContainText("return-15");
  await expect(page.getByTestId("bill-history")).toContainText("bank-54632");
  await capture(page, "invoice-history-ar");
  expect((await read()).events.map((e: { kind: string }) => e.kind)).toEqual(["issued", "payment", "payment_reversed", "payment", "refund"]);
  expect((await get("/overview")).collected).toBeCloseTo(previous.collected);
  expect(await accessibilityFailures(page)).toEqual([]);
});

test("replacing an unpaid bill links the correction, void requires impact and reason, and no paid bill can be voided", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const { get } = await platform(page, request, "/invoices?new=1&tenant=" + tenant.id);
  await expect(issue(page)).toBeVisible({ timeout: 3600 });
  const date = (await get("/overview")).asOf;
  await page.locator("#dueDate").fill(date);
  await page.locator("#billAmount").fill("93.25");
  await expect(issue(page)).toBeDisabled();
  await page.locator("#overrideReason").fill("Credit agreed on prior service");
  await issue(page).click();
  await page.getByTestId("bill-replace").click();
  const [first] = await get("/invoices?tenantId=" + tenant.id);
  await expect(page.locator("#billAmount")).toHaveValue("93.25");
  await expect(page.locator("#billCompany")).toBeDisabled();
  await page.locator("#billAmount").fill("99.00");
  await page.locator("#dueDate").fill(date);
  await expect(issue(page)).toBeDisabled();
  await page.locator("#correctionReason").fill("Confirmed correct contract fee");
  await issue(page).click();
  await expect(details(page)).toContainText("99.00");
  const updated = await get("/invoices/" + first.id);
  expect(updated.status).toBe("void");
  const replacement = await get("/invoices/" + updated.replacedById);
  expect(replacement.replacesInvoiceId).toBe(first.id);
  await page.getByTestId("bill-void").click();
  const approval = page.getByTestId("entry-form");
  await expect(approval).toContainText(tenant.companyCode);
  await expect(approval).toContainText(replacement.invoiceNumber);
  await expect(confirm(page)).toBeDisabled();
  await page.locator("#entryReason").fill("Company cancelled this invoice");
  await confirm(page).click();
  await expect(page.getByTestId("bill-pay")).toHaveCount(0);
  await expect(page.getByTestId("bill-history")).toContainText("Company cancelled this invoice");
  expect((await get("/invoices/" + replacement.id)).status).toBe("void");
});

test("a paid invoice in another tab cannot be collected or voided twice", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const { get, change } = await platform(page, request, "/invoices");
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const date = (await get("/overview")).asOf;
  const inv = await change("/invoices", { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision,
    billingInterval: sub.billingInterval, periodStart: sub.periodStart, periodEnd: sub.periodEnd, rate: sub.rate, amount: sub.rate,
    currency: "ILS", dueDate: date });
  await page.goto("/admin/invoices?invoice=" + inv.id);
  await page.getByTestId("bill-pay").click({ timeout: 3400 });
  await page.locator("#entryReference").fill("bank-400");
  await page.locator('#entryMethod input[value="bank"]').check();
  await page.locator("#entryConfirmed").check();
  await change("/invoices/" + inv.id + "/pay", { revision: inv.revision, amount: sub.rate, paymentReference: "bank-400",
    paymentMethod: "bank", paidAt: date });
  await confirm(page).click();
  await expect(page.getByTestId("entry-form").getByRole("alert")).toContainText(/changed/);
  await expect(confirm(page)).toBeDisabled();
  await page.getByRole("button", { name: "Reload latest" }).click();
  await expect(page.getByTestId("bill-pay")).toHaveCount(0);
  await expect(page.getByTestId("bill-void")).toHaveCount(0);
  await expect(page.getByTestId("bill-refund")).toBeVisible();
  expect((await get("/invoices/" + inv.id)).events).toHaveLength(2);
});

test("no price is invented for free, retired or missing plans and unavailable subscriptions", async ({ page, request }) => {
  const free = await shop(request, "blank", "trial");
  const pro = await shop(request);
  const { get } = await platform(page, request, "/invoices?new=1&tenant=" + free.tenant.id);
  await expect(page.getByTestId("unbillable")).toBeVisible({ timeout: 3500 });
  await expect(page.locator("#billAmount")).toHaveCount(0);
  const plans = await get("/plans");
  for (const retired of [true, false]) {
    await page.route("**/admin/plans", route => route.fulfill({ json: {
      data: retired ? plans.map((p: { code: string }) => p.code === "pro" ? { ...p, active: false } : p)
        : plans.filter((p: { code: string }) => p.code !== "pro"),
    } }), { times: 1 });
    await page.goto("/admin/invoices?new=1&tenant=" + pro.tenant.id);
    await expect(page.getByTestId("unbillable")).toBeVisible();
    await expect(issue(page)).toHaveCount(0);
  }
  await page.route("**/admin/tenants/*/subscription", route => route.fulfill({ status: 404, json: { error: { code: "not_found" } } }), { times: 1 });
  await page.reload();
  await expect(page.getByTestId("unbillable")).toBeVisible();
  await expect(page.locator("#billAmount")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("49.00");
});

test("the same service period cannot be issued from two open forms and stale terms require another review", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const path = "/invoices?new=1&tenant=" + tenant.id;
  const { get, change } = await platform(page, request, path);
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const date = (await get("/overview")).asOf;
  await expect(issue(page)).toBeVisible({ timeout: 3400 });
  await page.locator("#dueDate").fill(date);
  const after = await change("/subscriptions/" + sub.id, { revision: sub.revision, billingStatus: "due", reason: "Billing day" }, "PATCH");
  await issue(page).click();
  await expect(form(page).getByRole("alert")).toContainText(/changed/);
  await page.getByRole("button", { name: "Reload latest" }).click();
  await page.locator("#dueDate").fill(date);
  await change("/invoices", { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: after.revision,
    billingInterval: sub.billingInterval, periodStart: sub.periodStart, periodEnd: sub.periodEnd, rate: sub.rate, amount: sub.rate,
    currency: "ILS", dueDate: date });
  await issue(page).click();
  await expect(form(page).getByRole("alert")).toContainText(/period/i);
  expect(await get("/invoices?tenantId=" + tenant.id)).toHaveLength(1);
});


test("a corrected invoice can reapply a verified receipt only after explicit confirmation", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const { get, change } = await platform(page, request, "/invoices");
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const asOf = (await get("/overview")).asOf;
  const draft = { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision, billingInterval: sub.billingInterval,
    periodStart: sub.periodStart, periodEnd: sub.periodEnd, rate: sub.rate, amount: sub.rate, currency: "ILS", dueDate: asOf };
  const first = await change("/invoices", draft);
  const path = "/invoices/" + first.id;
  await change(path + "/pay", { revision: 1, paymentMethod: "bank", paymentReference: "verified-309", paidAt: asOf, amount: sub.rate });
  const reversal = await change(path + "/reverse-payment", { revision: 2, reason: "Correct service agreement" });
  const next = await change("/invoices", { ...draft, replacesInvoiceId: first.id,
    correctionReason: "Update terms on file", replacesRevision: reversal.revision });
  await page.goto("/admin/invoices?invoice=" + next.id);
  await page.getByTestId("bill-pay").click();
  await expect(page.locator("#entryConfirmed")).toBeDisabled();
  await page.locator('#entryMethod input[value="cash"]').check();
  await page.locator("#entryReference").fill("a-different-payment");
  await page.locator("#entryConfirmed").check();
  await page.locator("#restorePayment").check();
  await expect(page.locator("#entryConfirmed")).not.toBeChecked();
  await expect(confirm(page)).toBeDisabled();
  await expect(page.locator("#entryReference")).toHaveCount(0);
  await expect(page.getByTestId("entry-form")).toContainText("verified-309");
  await page.locator("#entryConfirmed").check();
  await confirm(page).click();
  await expect(page.getByTestId("bill-history")).toContainText("Original payment reapplied");
  expect((await get("/invoices/" + next.id)).events[1].relatedPaymentId).toBe(reversal.events[2].id);
  await page.getByRole("link", { name: "View original" }).click();
  await expect(details(page)).toContainText(first.invoiceNumber);
  await expect(page.getByRole("link", { name: "View replacement" })).toBeVisible();
});

test("searching for another company never submits the selected company's invoice", async ({ page, request }) => {
  const { tenant } = await shop(request, "blank", "basic");
  const { tenant: other } = await shop(request, "blank", "pro");
  const posts: string[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/admin/invoices")) posts.push(req.postDataJSON().tenantId);
  });
  // Real companies handle the draft and issue requests. Extra search choices only exercise the long list.
  await page.route("**/admin/tenants", async route => {
    const response = await route.fetch();
    const data = (await response.json()).data;
    await route.fulfill({ json: { data: [...data, ...Array.from({ length: 21 }, (_, i) =>
      ({ ...tenant, id: "sample-" + i, companyCode: "sample-" + i }))] } });
  });
  const { get } = await platform(page, request, "/invoices?new=1&tenant=" + tenant.id);
  const date = (await get("/overview")).asOf;
  await page.locator("#dueDate").fill(date);
  await expect(issue(page)).toBeEnabled();
  const filter = page.locator("#companyFilter");
  await filter.pressSequentially(other.companyCode);
  await filter.press("Enter");
  await expect(page.locator("#billCompany")).toHaveValue("", { timeout: 2000 });
  await expect(form(page)).toHaveCount(0);
  await expect(filter).toHaveValue(other.companyCode);
  await page.locator("#billCompany").selectOption(other.id);
  await expect(page.locator("#dueDate")).toHaveValue("");
  await expect(page.locator("#billAmount")).toHaveValue("99.00");
  expect(posts).toEqual([]);
  expect(await get("/invoices?tenantId=" + tenant.id)).toEqual([]);
});

test("returning to a company reads renewed terms before starting its draft and keeps edits on refresh", async ({ page, request }) => {
  const { tenant } = await shop(request, "blank", "basic");
  const { tenant: other } = await shop(request, "blank", "pro");
  const { get, change } = await platform(page, request, "/invoices?new=1&tenant=" + tenant.id);
  const path = "/tenants/" + tenant.id;
  const sub = await get(path + "/subscription");
  await expect(page.locator("#serviceStart")).toHaveValue(sub.periodStart);
  await page.locator("#billCompany").selectOption(other.id);
  await expect(page.locator("#billAmount")).toHaveValue("99.00");
  const renewed = await change(path + "/renew", { revision: sub.revision, planId: sub.planId,
    expectedEarly: true, expectedPeriodStart: sub.periodEnd, expectedPeriodEnd: anniversary(sub.periodEnd, sub.billingInterval, sub.anchorDate),
    rate: sub.rate, billingInterval: sub.billingInterval, reason: "Next month" });
  expect(renewed.periodStart).not.toBe(sub.periodStart);
  await page.locator("#billCompany").selectOption(tenant.id);
  await expect(page.locator("#serviceStart")).toHaveValue(renewed.periodStart, { timeout: 2200 });
  await page.locator("#billNote").fill("Keep this draft");
  const refreshed = page.waitForResponse(r => r.url().endsWith(path + "/subscription"));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await refreshed;
  await expect(page.locator("#billNote")).toHaveValue("Keep this draft");
});

// Insert only the post-import rows for this new synthetic shop in the guarded local fixture.
function importedBankReceipt(baseURL: string | undefined, tenantId: string, code: string, subscriptionId: string, day: string) {
  expect(code).toMatch(/^shop-[a-f0-9]{8}-[a-f0-9]$/);
  const id = () => "0" + crypto.randomUUID().replaceAll("-", "").slice(0, 25);
  const invoice = id();
  const db = openFixture(baseURL);
  try {
    db.exec("BEGIN IMMEDIATE");
    const inserted = db.prepare(`
      INSERT INTO platform_invoices (id, tenant_id, subscription_id, invoice_number, amount, currency,
        period_start, period_end, issued_at, due_date, status, paid_at, payment_method,
        service_from, service_until, due_on, created_at, updated_at)
      SELECT :invoice, t.id, s.id, :number, 99, 'ILS', :day, :end, :day, :end, 'paid', :paid, 'bank',
        :day, :end, :end, :day, :paid
      FROM tenants t JOIN platform_subscriptions s ON t.id = s.tenant_id
      WHERE t.id = :tenant AND t.company_code = :code AND t.owner_email = :email
        AND s.id = :sub AND s.status = 'active' AND s.currency = 'ILS' AND s.rate = 99
    `).run({ ":invoice": invoice, ":number": "OLD-" + code, ":tenant": tenantId, ":code": code,
      ":email": code + "@example.test", ":sub": subscriptionId, ":day": day, ":end": addDays(day, 1), ":paid": day + " 09:00:00" });
    expect(inserted.changes).toBe(1);
    db.prepare(`INSERT INTO platform_invoice_events
      (id, invoice_id, revision, kind, amount, currency, effective_date, recorded_at, payment_method)
      VALUES (?, ?, 1, 'payment', 99, 'ILS', ?, ?, 'bank')`).run(id(), invoice, day, day + " 09:00:00");
    db.exec("COMMIT");
  } finally { db.close(); }
  return invoice;
}

for (const locale of ["ar", "en"] as const) {
  test("a billing admin links bank evidence to an imported payment across months · " + locale, async ({ page, request, baseURL }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: ar ? 360 : 1280, height: 800 });
    const { tenant } = await shop(request, "blank", "pro");
    const { get } = await platform(page, request, "/invoices", locale);
    const sub = await get("/tenants/" + tenant.id + "/subscription");
    const before = await get("/overview");
    const day = addDays(before.periodStart, -1);
    const id = importedBankReceipt(baseURL, tenant.id, tenant.companyCode, sub.id, day);
    const source = () => get("/invoices/" + id);
    const original = (await source()).events[0];
    expect(original).toMatchObject({ kind: "payment", date: day, method: "bank", actorAdminId: null, reference: null });
    await page.goto("/admin/invoices?invoice=" + id);
    await page.getByTestId("bill-reverse-payment").click();
    const warning = page.getByTestId("legacy-transfer-warning");
    await expect(warning).toContainText(ar ? "كشف البنك" : "bank statement");
    await expect(confirm(page)).toBeDisabled();
    await capture(page, "legacy-bank-warning-" + locale);
    await page.locator("#entryReason").fill(ar ? "تصحيح فترة الخدمة" : "Wrong service period");
    await confirm(page).click();
    await page.getByTestId("bill-replace").click();
    await page.locator("#serviceStart").fill(sub.periodStart);
    await page.locator("#serviceEnd").fill(sub.periodEnd);
    await page.locator("#dueDate").fill(before.asOf);
    await page.locator("#correctionReason").fill(ar ? "الفترة المتفق عليها" : "Agreed service dates");
    await issue(page).click();
    const action = page.getByTestId("bill-link-bank");
    await expect(action).toHaveText(ar ? "ربط الحوالة الأصلية" : "Link original transfer");
    const prior = await source();
    expect(prior).toMatchObject({ status: "void", paymentReference: null });
    const read = () => get("/invoices/" + prior.replacedById);
    expect(await read()).toMatchObject({ status: "issued", paidAt: null, paymentReference: null,
      priorPayment: { reference: null, requiresBankEvidence: true, date: day, reversalId: prior.events[1].id } });
    await expect(page.getByTestId("bill-pay")).toHaveText(ar ? "تسجيل دفعة جديدة" : "Record a new payment");
    await page.getByTestId("bill-pay").click();
    await expect(page.locator("#entryDate")).toHaveAttribute("min", before.asOf);
    await page.getByRole("button", { name: ar ? "إلغاء" : "Cancel", exact: true }).click();
    await action.click();
    const entry = page.getByTestId("entry-form");
    await expect(entry).toContainText(prior.invoiceNumber);
    await expect(entry.locator("time")).toHaveAttribute("datetime", day);
    await expect(entry.locator("#entryDate, #entryMethod, #restorePayment")).toHaveCount(0);
    const reference = page.locator("#entryReference");
    const check = page.locator("#entryConfirmed");
    await expect(reference).toHaveValue("");
    await expect(check).not.toBeChecked();
    await expect(confirm(page)).toBeDisabled();
    const evidence = "TR-" + tenant.companyCode;
    await reference.fill("\u200B");
    await expect(check).toBeDisabled();
    await reference.fill(evidence + "-typo");
    await expect(confirm(page)).toBeDisabled();
    await check.check();
    await reference.fill(evidence);
    await expect(check).not.toBeChecked();
    await expect(confirm(page)).toBeDisabled();
    await page.getByRole("button", { name: ar ? "English" : "العربية" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "ltr" : "rtl");
    await expect(reference).toHaveValue(evidence);
    await page.getByRole("button", { name: ar ? "العربية" : "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    await check.check();
    await capture(page, "legacy-bank-link-" + locale);
    expect(await accessibilityFailures(page)).toEqual([]);
    const keys = await lostReply(page, "invoices/*/pay");
    await confirm(page).click();
    await expect(entry.getByRole("alert")).toBeVisible();
    await expect(reference).toBeDisabled();
    await confirm(page).click();
    await expect(page.getByTestId("bill-history")).toContainText(evidence);
    expectRetry(keys);
    const result = await read();
    expect(result).toMatchObject({ status: "paid", paidAt: day, amount: 99, paymentMethod: "bank", paymentReference: evidence });
    expect(result.events).toHaveLength(2);
    expect(result.events[1]).toMatchObject({ kind: "payment", date: day, relatedPaymentId: prior.events[1].id, reference: evidence });
    expect((await source()).events[0]).toEqual(original);
    const logs = await get("/audit-logs?action=invoice.paid&targetId=" + result.id);
    expect(logs).toHaveLength(1);
    expect(logs[0].after).toMatchObject({ reasonCode: "verified_legacy_bank_transfer", eventId: result.events[1].id });
    expect(JSON.stringify(logs)).not.toContain(evidence);
    expect((await get("/overview")).collected).toBe(before.collected);
    await page.goto("/admin/audit?tenant=" + tenant.id + "&action=invoice.paid");
    const feed = page.getByTestId("activity-list");
    await expect(feed).toContainText(ar ? "تم التحقق من الحوالة الأصلية" : "Original bank transfer verified");
    await expect(feed).not.toContainText(evidence);
  });
}
