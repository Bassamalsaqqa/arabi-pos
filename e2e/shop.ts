import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const base = "http://127.0.0.1:8001/api/v1";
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
  const code = "shop-" + crypto.randomUUID().slice(0, 10);
  const owner = { username: "owner", password: "test-register-54321", companyCode: code };
  const response = await request.post(base + "/admin/tenants", {
    headers, data: { companyCode: code, name: "Palestine Market", nameAr: "سوق فلسطين", ownerName: "Shop Owner",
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
