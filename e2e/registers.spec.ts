import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const count of [0, 1, 2]) {
  test(`open a shared drawer at explicit zero with ${count} registers`, async ({ page, request }) => {
    const { headers, session } = await shop(request);
    for (let i = 0; i < count; i++) {
      const register = await request.post(base + "/registers", { headers, data: { name: "Counter " + i, code: "REG-" + i } });
      expect(register.ok()).toBeTruthy();
    }
    await visit(page, session.token, "/pos", count === 1 ? "ar" : "en");
    const opening = page.locator("#opening-float");
    const submit = page.getByRole("button", { name: /^(Open cash session|فتح جلسة صندوق)$/ });
    await expect(submit).toBeDisabled();
    await opening.fill("٠٫٠٠");
    if (count === 2) {
      await expect(submit).toBeDisabled();
      await page.locator("select").selectOption({ index: 2 });
      let interrupted = false;
      await page.route("**/registers/select", route => {
        if (interrupted) return route.continue();
        interrupted = true;
        return route.fulfill({ status: 503, json: { message: "Try again" } });
      });
      await submit.click();
      await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
      await expect(opening).toHaveValue("0.00");
    }
    await expect(submit).toBeEnabled();
    const posted = page.waitForResponse(r => r.url().endsWith("/api/v1/cash-sessions") && r.request().method() === "POST");
    await submit.click();
    const response = await posted;
    expect(response.status(), await response.text()).toBe(201);
    expect((await response.json()).data.openingFloat).toBe(0);
    await expect(page.getByRole("dialog")).not.toBeVisible();
    await expect(page.locator(".till-products")).toBeVisible();
    const me = await request.get(base + "/auth/me", { headers });
    expect((await me.json()).data.register?.code ?? null).toBe(count ? "REG-" + (count - 1) : null);
    await page.reload();
    await expect(page.locator(".till-products")).toBeVisible();
    await expect(page.getByRole("dialog")).not.toBeVisible();
  });
}

test("a new operator must choose an active register before taking payment on a shared shift", async ({ page, request }) => {
  const { headers, login } = await shop(request);
  const opening = await request.post(base + "/cash-sessions", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 } });
  expect(opening.ok()).toBeTruthy();
  const register = await request.post(base + "/registers", { headers, data: { name: "Front", code: "REG-1" } });
  const id = (await register.json()).data.id;
  const auth = await login();
  await visit(page, auth.token, "/pos");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Front");
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  const deactivate = await request.patch(base + "/registers/" + id, { headers, data: { active: false } });
  expect(deactivate.ok()).toBeTruthy();
  await dialog.getByRole("button", { name: "Use register" }).click();
  await expect(dialog).toContainText("No register is active");
  await expect(dialog.getByRole("button", { name: "Use register" })).toBeDisabled();
});
