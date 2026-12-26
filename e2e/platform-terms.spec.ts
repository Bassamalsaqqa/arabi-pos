import { anniversary } from "../src/utils/billing";
import { expect, test, type Page } from "@playwright/test";
import { shop } from "./shop";
import { capture, platform } from "./platform";

const later = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const actions = (page: Page) => page.getByTestId("subscription-actions");
const preview = (page: Page) => page.getByTestId("terms-preview");
const confirm = (page: Page) => page.getByTestId("confirm-terms");
async function submit(page: Page) {
  await expect(confirm(page)).toBeDisabled();
  await page.locator("#termsReason").fill("Owner verified terms in person");
  await confirm(page).click();
  await expect(preview(page)).toHaveCount(0);
}

test("trial extension cannot shorten, a yearly activation uses a current price, and cancellation leaves a renewal path", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { change, get } = await platform(page, request, "/subscriptions", "ar");
  const code = "trial-" + crypto.randomUUID().slice(0, 8);
  const { tenant } = await change("/tenants", { companyCode: code, name: "مشغل القدس", ownerName: "أكرم",
    ownerEmail: code + "@example.test", ownerUsername: "owner", ownerPassword: "setup-test-54321", branchName: "القدس" });
  const current = () => get("/tenants/" + tenant.id + "/subscription");
  const before = await current();
  await page.goto("/admin/tenants?tenant=" + tenant.id);
  await expect(actions(page)).toBeVisible({ timeout: 3500 });
  await page.getByTestId("action-extend").click();
  const end = page.locator("#extendUntil");
  await end.fill(later(before.periodEnd, -1));
  await expect(confirm(page)).toBeDisabled();
  await end.fill(later(before.periodEnd, 4));
  await expect(preview(page)).toContainText(tenant.name);
  await submit(page);
  expect((await current()).periodEnd).toBe(later(before.periodEnd, 4));
  await page.getByTestId("action-renew").click();
  await page.locator("#termsPlan").selectOption("plan_pro");
  await page.locator("#termsInterval").selectOption("yearly");
  const plan = await get("/plans/plan_pro");
  await expect(preview(page)).toContainText(plan.yearlyPrice.toFixed(2));
  await capture(page, "company-annual-terms-ar");
  await submit(page);
  expect(await current()).toMatchObject({ planId: plan.id, status: "active", billingInterval: "yearly", rate: plan.yearlyPrice });
  await page.getByTestId("action-cancel").click();
  await expect(preview(page)).toContainText("البيع");
  await expect(preview(page)).toContainText(tenant.name);
  await submit(page);
  await expect(page.getByTestId("action-extend")).toHaveCount(0);
  await expect(page.getByTestId("action-renew")).toBeVisible();
  expect((await current()).access).toMatchObject({ mode: "restricted", reason: "cancelled" });
  await page.getByTestId("action-renew").click();
  await submit(page);
  expect((await current()).access.mode).toBe("full");
});

test("change plan previews excess branches and menu impact, pause and resume preserve the due flag and grace", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const id = tenant.id;
  const { change, get } = await platform(page, request, "/subscriptions");
  await change("/tenants/" + id + "/stores", { name: "Jenin" });
  const current = () => get("/tenants/" + id + "/subscription");
  const old = await current();
  await page.reload();
  const search = page.locator("#subscriptionSearch");
  await expect(search).toBeVisible({ timeout: 3500 });
  await search.fill(tenant.companyCode);
  await page.getByRole("main").getByRole("link").filter({ hasText: tenant.companyCode }).click();
  await page.getByTestId("action-change-plan").click();
  await page.locator("#termsPlan").selectOption("plan_basic");
  await expect(preview(page)).toContainText("Above guidance");
  await expect(preview(page)).toContainText(/menu/i);
  await expect(preview(page)).toContainText(old.rate.toFixed(2));
  await capture(page, "downgrade-preview");
  const immediate = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/change-plan"));
  await submit(page);
  const body = (await immediate).postDataJSON();
  for (const field of ["expectedPeriodStart", "expectedPeriodEnd", "expectedEarly"]) expect(body).not.toHaveProperty(field);
  expect(await current()).toMatchObject({ planId: "plan_basic", periodEnd: old.periodEnd });
  expect((await get("/tenants/" + id)).stores).toHaveLength(2);
  await page.getByTestId("action-edit").click();
  await page.locator("#collectionState").selectOption("due");
  await page.locator("#graceUntil").fill(later(old.periodEnd, 7));
  await submit(page);
  expect(await current()).toMatchObject({ billingStatus: "due", graceDate: later(old.periodEnd, 7) });
  await page.getByTestId("action-pause").click();
  await expect(preview(page)).toContainText(tenant.name);
  await submit(page);
  expect((await current()).access.mode).toBe("restricted");
  await expect(page.getByTestId("action-change-plan")).toHaveCount(0);
  await page.getByTestId("action-resume").click();
  await submit(page);
  expect(await current()).toMatchObject({ billingStatus: "due", graceDate: later(old.periodEnd, 7), access: { mode: "warning" } });
});

test("stale renewal asks for current terms instead of repeating or extending the old period", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const path = "/tenants/" + tenant.id;
  const { change, get } = await platform(page, request, "/tenants?tenant=" + tenant.id + "&tab=subscription");
  const old = await get(path + "/subscription");
  await page.getByTestId("action-renew").click({ timeout: 4000 });
  await page.locator("#termsReason").fill("Agent A");
  const next = await change(path + "/renew", { revision: old.revision, planId: old.planId,
    expectedEarly: true, expectedPeriodStart: old.periodEnd, expectedPeriodEnd: anniversary(old.periodEnd, old.billingInterval, old.anchorDate),
    rate: old.rate, billingInterval: old.billingInterval, reason: "Agent B" });
  await confirm(page).click();
  await expect(preview(page).getByRole("alert")).toContainText("changed");
  await expect(confirm(page)).toBeDisabled();
  await page.getByRole("button", { name: "Reload latest" }).click();
  await expect(preview(page)).toHaveCount(0);
  expect((await get(path + "/subscription")).revision).toBe(next.revision);
});

test("plan editor shows affected shops and keeps the original terms while applying changes only once", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const { change, get } = await platform(page, request, "/plans");
  const plan = await get("/plans/plan_pro");
  const sub = () => get("/tenants/" + tenant.id + "/subscription");
  const original = await sub();
  await page.getByTestId("edit-plan_pro").click({ timeout: 3400 });
  await page.locator("#monthlyPrice").fill("١٠٣٫٢٥");
  await page.locator("#planMenu").uncheck();
  const review = page.getByTestId("review-plan");
  await expect(review).toContainText("103.25");
  await expect(review).toContainText("99.00");
  await expect(review).toContainText(tenant.companyCode);
  const save = page.getByTestId("save-plan");
  await expect(save).toBeDisabled();
  await page.locator("#planReason").fill("Annual catalog review");
  await capture(page, "plan-editor");
  const keys: string[] = [];
  await page.route("**/admin/plans/plan_pro", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length > 1) return route.continue();
    expect((await route.fetch()).status()).toBe(200);
    await route.fulfill({ status: 502, json: {} });
  });
  try {
    await save.click();
    await expect(review.getByRole("alert")).toBeVisible();
    await save.click();
    await expect(review).toHaveCount(0);
    const updated = await get("/plans/plan_pro");
    expect(updated).toMatchObject({ revision: plan.revision + 1, monthlyPrice: 103.25, capabilities: { onlineMenu: false } });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect((await sub()).rate).toEqual(original.rate);
    await page.goto("/admin/tenants?tenant=" + tenant.id);
    await page.getByTestId("action-renew").click();
    await expect(preview(page)).toContainText(/change plan/i);
    await page.locator("#termsReason").fill("Test a renewal on different terms");
    await expect(confirm(page)).toBeDisabled();
  } finally {
    await change("/plans/plan_pro", { monthlyPrice: plan.monthlyPrice, capabilities: plan.capabilities,
      revision: (await get("/plans/plan_pro")).revision, reason: "Restore test catalog" }, "PATCH");
  }
});

test("plan review counts include a legacy company whose menu relies on its assigned plan without a subscription", async ({ page, request }) => {
  const { tenant } = await shop(request);
  await page.route("**/admin/subscriptions", async route => {
    const response = await route.fetch();
    const { data } = await response.json();
    await route.fulfill({ json: { data: data.filter((row: { tenantId: string }) => row.tenantId !== tenant.id) } });
  });
  await platform(page, request, "/subscriptions?plan=plan_pro", "ar");
  const results = page.getByTestId("terms-results");
  await expect(results).toContainText(tenant.companyCode, { timeout: 2800 });
  await expect(results.getByRole("link").filter({ hasText: tenant.companyCode })).toContainText("تأكيد");
  await capture(page, "plan-impact-ar");
});

test("renewal submits the reviewed dates and retains the overdue flag without taking a payment", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const { change, get } = await platform(page, request, "/subscriptions");
  const current = () => get("/tenants/" + tenant.id + "/subscription");
  const original = await current();
  await change("/subscriptions/" + original.id, { billingStatus: "overdue", reason: "Aging", revision: original.revision }, "PATCH");
  await page.goto("/admin/tenants?tenant=" + tenant.id);
  await page.getByTestId("action-renew").click();
  const requestBody = page.waitForRequest(r => r.url().endsWith("/renew"));
  await submit(page);
  const payload = (await requestBody).postDataJSON();
  const renewed = await current();
  expect(payload).toMatchObject({ expectedPeriodStart: original.periodEnd, expectedPeriodEnd: renewed.periodEnd, expectedEarly: true });
  expect(renewed.billingStatus).toBe("overdue");
  await expect(page.locator("main")).toContainText("Overdue");
});
