import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { admin, base } from "./shop";

export async function platform(page: Page, request: APIRequestContext, path: string, locale: "ar" | "en" = "en") {
  const headers = await admin(request);
  await page.goto("/admin/login");
  await page.evaluate(({ token, locale }) => {
    sessionStorage.setItem("pos.remote.admin-token", token);
    localStorage.setItem("pos.locale", locale);
  }, { token: headers.Authorization.split(" ")[1], locale });
  await page.goto("/admin" + path);
  const get = async (url: string) => {
    const response = await request.get(base + "/admin" + url, { headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const change = async (url: string, data: object, method = "POST", key = crypto.randomUUID()) => {
    const response = await request.fetch(base + "/admin" + url, { method, headers: { ...headers, "Idempotency-Key": key }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  return { get, change, headers };
}

export async function capture(page: Page, name: string) {
  await page.evaluate(async () => { await document.fonts.ready; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator('[role="dialog"], main').evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1).length)).toBe(0);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + name + ".png", animations: "disabled" });
}
