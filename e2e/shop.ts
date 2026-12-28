import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { origins } from "../scripts/e2e-fixture.mjs";

const { api, pos, menu } = origins();
export { pos, menu };
export const base = api + "/api/v1";
export const bearer = (token: string) => ({ Authorization: "Bearer " + token, Accept: "application/json" });

export async function admin(request: APIRequestContext) {
  const login = await request.post(base + "/admin/auth/login", {
    data: { email: "admin@palsync.test", password: "admin123" },
  });
  expect(login.ok()).toBeTruthy();
  return bearer((await login.json()).data.token);
}

export async function shop(request: APIRequestContext, preset = "market", plan = "pro") {
  const headers = await admin(request);
  const plans = await request.get(base + "/admin/plans", { headers });
  expect(plans.ok()).toBeTruthy();
  const terms = (await plans.json()).data.find((row: { code: string }) => row.code === plan);
  expect(terms?.active).toBeTruthy();
  const code = "shop-" + crypto.randomUUID().slice(0, 10);
  const owner = { username: "owner", password: "test-register-54321", companyCode: code };
  const response = await request.post(base + "/admin/tenants", {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data: { companyCode: code, billingInterval: 'monthly', rate: terms.monthlyPrice, name: "Palestine Market", nameAr: "سوق فلسطين", ownerName: "Shop Owner",
      ownerUsername: owner.username, ownerPassword: owner.password, ownerEmail: code + "@example.test",
      branchName: "Ramallah", branchNameAr: "رام الله", plan, status: "active", preset },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const created = (await response.json()).data;
  const login = async () => {
    const result = await request.post(base + "/auth/login", { data: owner });
    expect(result.ok()).toBeTruthy();
    return (await result.json()).data;
  };
  const session = await login();
  return { ...created, owner, login, session, headers: bearer(session.token), adminHeaders: headers };
}

export async function visit(page: Page, token: string, path: string, locale: "ar" | "en" = "en") {
  await page.goto("/login");
  await page.evaluate(({ token, locale }) => {
    sessionStorage.setItem("pos.remote.merchant-token", token);
    localStorage.setItem("pos.locale", locale);
  }, { token, locale });
  await page.goto(path);
}

export async function billing(request: APIRequestContext, tenant: string) {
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
