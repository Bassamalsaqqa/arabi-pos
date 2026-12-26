import { expect, test } from "@playwright/test";
import { capture, platform } from "./platform";
import { shop } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("retirement reviews a new assignment before retrying a lost reply · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: ar ? 390 : 1280, height: 844 });
    const { tenant } = await shop(request, "blank");
    const { get, change } = await platform(page, request, "/plans", locale);
    const path = "/plans/plan_pro";
    const original = await get(path);
    const review = page.getByTestId("review-plan");
    const save = page.getByTestId("save-plan");
    const consent = review.getByRole("checkbox");
    const reason = ar ? "مراجعة الشركات" : "Reviewed companies";
    await page.getByTestId("edit-plan_pro").click();
    await page.locator("#planReason").fill(reason);
    await page.route("**/admin/plans/plan_pro/retirement-impact", route =>
      route.fulfill({ status: 503, json: {} }), { times: 1 });
    await page.locator("#planActive").uncheck();
    const retry = ar ? "حاول مرة أخرى" : "Try again";
    await expect(review.getByRole("button", { name: retry })).toBeVisible();
    await expect(save).toBeDisabled();
    await review.getByRole("button", { name: retry }).click();
    const company = review.getByTestId("retirement-companies").getByRole("listitem").filter({ hasText: tenant.companyCode });
    await expect(company).toContainText(ar ? "لا تغيير على البيع" : "Sales unchanged");
    await expect(company).toContainText(ar ? "تتوقف القائمة الإلكترونية" : "Online menu stops");
    await expect(save).toBeDisabled();
    await consent.check();
    const added = await shop(request, "blank");
    const writes: { key: string; body: string | null }[] = [];
    await page.route("**/admin/plans/plan_pro", async route => {
      const req = route.request();
      if (req.method() !== "PATCH") return route.continue();
      writes.push({ key: req.headers()["idempotency-key"], body: req.postData() });
      if (writes.length !== 2) return route.continue();
      expect((await route.fetch()).status()).toBe(200);
      await route.fulfill({ status: 502, json: {} });
    });
    try {
      await save.click();
      await expect(review).toContainText(ar ? "تغيّرت الشركات" : "Companies or access changed");
      await expect(save).toBeDisabled();
      expect((await get(path)).active).toBe(true);
      await review.getByRole("button", { name: ar ? "تحميل آخر نسخة" : "Reload latest" }).click();
      await expect(review.getByTestId("retirement-companies")).toContainText(added.tenant.companyCode);
      await expect(consent).not.toBeChecked();
      await expect(page.locator("#planReason")).toHaveValue(reason);
      await expect(save).toBeDisabled();
      await capture(page, "retirement-refresh-" + locale);
      await consent.check();
      await save.click();
      await expect(save).toHaveText(retry);
      await save.click();
      await expect(review).toHaveCount(0);
      expect(writes).toHaveLength(3);
      expect(writes[1].key).toBeTruthy();
      expect(writes[1].key).not.toBe(writes[0].key);
      expect(writes[2]).toEqual(writes[1]);
      expect(await get(path)).toMatchObject({ active: false, revision: original.revision + 1 });
      expect((await get("/tenants/" + added.tenant.id + "/subscription")).access.mode).toBe("full");
    } finally {
      const current = await get(path);
      if (!current.active) await change(path, { active: true, revision: current.revision, reason: "Restore test plan" }, "PATCH");
    }
  });
}
