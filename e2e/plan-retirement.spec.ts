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
    const heading = review.getByRole("heading", { level: 2 });
    const companies = review.getByTestId("retirement-companies");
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
    await expect(page.getByRole("status").filter({ hasText: ar ? "تعذّر تحميل الأثر" : "Impact unavailable" })).toBeInViewport();
    await page.getByRole("button", { name: ar ? "راجع أثر الإيقاف" : "Review impact" }).click();
    await expect(heading).toBeFocused();
    await expect(review.getByRole("button", { name: retry })).toBeInViewport();
    await expect(save).toBeDisabled();
    await review.getByRole("button", { name: retry }).click();
    const company = companies.getByRole("listitem").filter({ hasText: tenant.companyCode });
    await expect(company).toContainText(ar ? "لا تغيير على البيع" : "Sales unchanged");
    await expect(company).toContainText(ar ? "تتوقف القائمة الإلكترونية" : "Online menu stops");
    await expect(heading).toBeFocused();
    await expect(companies.getByRole("listitem").first()).toBeInViewport({ ratio: 1 });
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
      await expect(page.getByRole("status").filter({ hasText: ar ? "يجب تحديث الأثر" : "Impact needs updating" })).toBeVisible();
      await expect(companies).toHaveCount(0);
      await expect(consent).toHaveCount(0);
      await expect(save).toBeDisabled();
      expect((await get(path)).active).toBe(true);
      await review.getByRole("button", { name: ar ? "تحميل آخر نسخة" : "Reload latest" }).click();
      await expect(companies).toContainText(added.tenant.companyCode);
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport({ ratio: 1 });
      await expect(companies.getByRole("listitem").first()).toBeInViewport({ ratio: 1 });
      await expect(review).not.toContainText("→");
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

  test("retirement distinguishes menu loss, sales cutoffs and an empty plan · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: ar ? 360 : 390, height: 800 });
    const { get } = await platform(page, request, "/plans", locale);
    const plan = await get("/plans/plan_pro");
    const active = page.locator("#planActive");
    const review = page.getByTestId("review-plan");
    const list = review.getByTestId("retirement-companies");
    const save = page.getByTestId("save-plan");
    const jump = page.getByRole("button", { name: ar ? "راجع أثر الإيقاف" : "Review impact" });
    const first = { id: "a", name: "Olive", nameAr: "الزيتون", companyCode: "olive-1", menuStops: true, sales: "unchanged", deadline: null };
    const deadline = "2032-05-21T10:00:00Z";
    const snapshots = [
      [first, { ...first, id: "b", companyCode: "olive-2", menuStops: false, sales: "restricted" }],
      [first, { ...first, id: "c", companyCode: "olive-3", sales: "deadline", deadline },
        { ...first, id: "d", companyCode: "olive-4", menuStops: false, sales: "stop" }],
      [],
    ];
    // Preview only. Never submit synthetic reviews.
    await page.route("**/admin/plans/plan_pro/retirement-impact", route =>
      route.fulfill({ json: { data: { token: "preview", companies: snapshots.shift() } } }));
    await page.getByTestId("edit-plan_pro").click();
    await page.locator("#planReason").fill("Review only");
    await active.uncheck();
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(review.getByRole("alert")).toHaveCount(0);
    await expect(review).not.toContainText(ar ? "يتوقف البيع فورًا" : "Sales stop immediately");
    await expect(review).not.toContainText(ar ? "يتوقف البيع عند انتهاء الفترة" : "Sales stop at period end");
    await expect(review.locator("#retirementImpact dd")).toHaveText("1");
    await expect(list.getByRole("listitem").last()).toContainText(ar ? "البيع متوقف أصلًا" : "Sales already paused");
    await expect(review.getByRole("checkbox")).not.toBeChecked();
    await expect(save).toBeDisabled();
    await expect(review).not.toContainText("→");
    await expect(review.getByText(ar ? "يسري من" : "Effective from")).toBeVisible();
    await jump.click();
    await expect(list).toBeInViewport();
    await capture(page, "retirement-menu-only-" + locale);
    await review.getByRole("checkbox").check();
    await expect(save).toBeEnabled();
    await active.check();
    await page.locator("#yearlyPrice").fill("١٢٣٤٫٥٦");
    await active.uncheck();
    await expect(review.getByRole("alert").locator("dd")).toHaveText(["1", "1", "2"]);
    await expect(list.getByRole("listitem").first()).toContainText("olive-4");
    const timed = list.getByRole("listitem").nth(1);
    await expect(timed).toContainText("olive-3");
    await expect(timed).toContainText(ar ? "يتوقف البيع عند انتهاء الفترة" : "Sales stop at period end");
    await expect(timed.locator("time")).toHaveAttribute("datetime", deadline);
    await expect(timed.locator("time")).toContainText("2032");
    await expect(review.getByRole("checkbox")).not.toBeChecked();
    await expect(save).toBeDisabled();
    const prices = review.locator("bdi[dir=ltr]").filter({ hasText: "→" });
    await expect(prices).toHaveCount(1);
    await expect(prices).toContainText(plan.yearlyPrice.toFixed(2));
    await expect(prices).toContainText(/1[,٬]?234\.56/);
    await jump.click();
    await expect(timed).toBeInViewport();
    await capture(page, "retirement-cutoffs-" + locale);
    await active.check();
    await active.uncheck();
    await expect(review.getByRole("link")).toContainText("· 0");
    await expect(review.getByRole("checkbox")).toHaveCount(0);
    await expect(review.getByRole("alert")).toHaveCount(0);
    await expect(list).toHaveCount(0);
    await expect(save).toBeEnabled();
  });
}
