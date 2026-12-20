import { expect, test } from "@playwright/test";
import { base, bearer, visit } from "./shop";
import { prepare } from "./till";

for (const state of ["posted", "unposted", "part", "reactivated", "cash before checkout"] as const) {
  test("supervisor reconciles a disabled cashier on this browser without a new sale · " + state, async ({ page, context, request }) => {
    const { owner, headers, session, post, stats } = await prepare(request, page);
    const employee = { username: "till", password: "staff-test-87654" };
    const cashier = await post("/users", { ...employee, role: "cashier", name: "Nour" });
    const login = await post("/auth/login", { ...employee, companyCode: owner.companyCode });
    const till = await context.newPage();
    await visit(till, login.token, "/pos");
    await till.getByRole("button", { name: /^Still water/ }).click();
    if (state === "part") {
      await till.getByRole("button", { name: "Other methods" }).click();
      const dialog = till.getByRole("dialog");
      await dialog.locator("#split-amount").fill("1.05");
      await dialog.getByLabel(/Terminal reference/).fill("fixture-150");
      await dialog.getByRole("checkbox").check();
      await dialog.getByRole("button", { name: /Record payment/ }).click();
    } else {
      await till.locator("#cash-received").fill("10.00");
      if (state === "posted" || state === "reactivated") {
        await till.route("**/orders/checkout-result?*", route => route.abort("failed"));
        await till.route("**/api/v1/orders", async route => {
          if (state === "posted") expect((await route.fetch()).status()).toBe(201);
          await route.abort("failed");
        });
        await till.locator(".pos-action-primary").click();
        await expect(till.getByRole("dialog")).toContainText("Sale awaiting confirmation");
      }
    }
    await till.close();
    const disabled = await request.patch(base + "/users/" + cashier.id, { headers, data: { active: false } });
    expect(disabled.ok(), await disabled.text()).toBeTruthy();
    const ar = state === "part";
    if (ar) await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, session.token, "/cash-sessions", ar ? "ar" : "en");
    const close = page.getByRole("button", { name: ar ? "إغلاق الجلسة" : "Close session", exact: true });
    await expect(close).toBeDisabled();
    const review = page.getByRole("button", { name: ar ? "مراجعة فواتير الجهاز" : "Review tickets on this device" });
    await expect(review).toBeVisible();
    await review.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Nour");
    await expect(dialog).not.toContainText("Still water");
    if (state === "posted") {
      await expect(dialog).toContainText("R-000001");
      await expect(dialog).toContainText("3.00");
      await expect(dialog).toContainText("7.00");
    } else if (state === "unposted" || state === "reactivated" || state === "cash before checkout") {
      await expect(dialog).toContainText("No sale recorded");
      await expect(dialog).toContainText("10.00");
    } else {
      await expect(dialog).toContainText("1.05");
      await expect(dialog).toContainText("fixture-150");
    }
    const submit = dialog.getByRole("button", { name: ar ? "حفظ المراجعة" : "Save review" });
    await expect(submit).toBeDisabled();
    await dialog.getByRole("textbox").fill("Checked ledger and terminal and returned any unposted tender");
    await expect(submit).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/supervisor-" + state + ".png" });
    if (state === "unposted" || state === "reactivated" || state === "cash before checkout") {
      await page.route("**/cash-sessions/recoveries", async route => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort("failed");
      }, { times: 1 });
      await submit.click();
      await expect(dialog.getByRole("alert")).toBeVisible();
      expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".accepted")))).toHaveLength(1);
      await page.keyboard.press("Escape");
      await expect(close).toBeDisabled();
      if (state === "reactivated" || state === "cash before checkout") {
        expect((await request.patch(base + "/users/" + cashier.id, { headers, data: { active: true } })).ok()).toBeTruthy();
        const renewed = await post("/auth/login", { ...employee, companyCode: owner.companyCode });
        const recovered = await context.newPage();
        await visit(recovered, renewed.token, "/pos");
        await expect(recovered.getByText(/supervisor settled/)).toBeVisible();
        await expect(recovered.locator(".till-lines article")).toHaveCount(0);
        await expect(close).toBeEnabled();
        await recovered.reload();
        await expect(recovered.getByRole("button", { name: /^Still water/ })).toBeVisible();
        await expect(recovered.locator(".till-lines article")).toHaveCount(0);
        expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
        return;
      }
      await page.reload();
      await review.click();
      await expect(dialog).toContainText("Review already recorded");
    }
    await submit.click();
    await expect(dialog).toHaveCount(0);
    await expect(close).toBeEnabled();
    await page.reload();
    await expect(close).toBeEnabled();
    expect(await stats()).toMatchObject({ orders: state === "posted" ? 1 : 0, expectedCash: state === "posted" ? 3 : 0 });
    expect((await request.get(base + "/auth/me", { headers: bearer(login.token) })).status()).toBe(401);
  });
}
