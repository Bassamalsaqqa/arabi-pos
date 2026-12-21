import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

test("owner pages through a busy drawer by keyboard and closes with the complete journal", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { session, headers } = await shop(request, "blank");
  const create = async (path: string, data: object): Promise<string> => {
    const response = await request.post(base + path, {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data,
    });
    expect(response.status()).toBe(201);
    return (await response.json()).data.id;
  };
  const id = await create("/cash-sessions", { openingFloat: 100 });
  const shift = "/cash-sessions/" + id;
  const ids: string[] = [];
  const reasons: string[] = [];
  const payIn = async () => {
    const reasonCode = "إيداع · Till " + String(ids.length + 1).padStart(3, "0");
    ids.push(await create(shift + "/events", { type: "pay_in", amount: 1, reasonCode }));
    reasons.unshift(reasonCode);
  };
  for (let i = 0; i < 76; i++) await payIn();

  for (const locale of ["ar", "en"] as const) {
    const ar = locale === "ar";
    const name = ar ? "سجل الحركات اليدوية" : "Movement journal";
    const expected = ar ? [...reasons] : [...reasons, "Opening float"];
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 800 });
    await visit(page, session.token, "/cash-sessions", locale);
    await page.getByRole("button", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name, exact: true });
    const history = dialog.getByRole("region", { name, exact: true });
    const rows = history.getByRole("listitem");
    const more = history.getByRole("button", { name: ar ? "عرض المزيد" : "Show more" });
    const refresh = history.getByRole("button", { name: ar ? "تحديث" : "Refresh" });
    await expect(history).toHaveCSS("direction", ar ? "rtl" : "ltr");
    await expect(rows).toHaveCount(25);
    await expect(rows).toContainText(expected.slice(0, 25));
    await history.focus();
    for (const end of [50, 75, 100]) {
      await expect(refresh).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(more).toBeFocused();
      await page.keyboard.press("Enter");
      // At page four the first 25 rows drop out, including the original newest movement.
      const retained = expected.slice(Math.max(0, end - 75), end);
      await expect(rows).toHaveCount(retained.length);
      await expect(rows).toContainText(retained);
      const batch = history.getByRole("list").last();
      await expect(batch.locator("..")).toBeFocused();
      await expect(batch.getByRole("listitem").first()).toBeInViewport();
    }
    await expect(more).toHaveCount(0);
    for (const element of [dialog, history]) {
      expect(await element.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    // Refresh must include a pay-in posted while the operator was reading older rows.
    if (ar) await payIn();
    await page.keyboard.press("Shift+Tab");
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(25);
    await expect(rows).toContainText(reasons.slice(0, 25));
    await expect(refresh).toHaveCount(0);
    await expect(more).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }

  const close = page.getByRole("button", { name: "Close session", exact: true });
  await close.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#closing-amount").fill("177");
  const report = page.waitForResponse(response =>
    response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(shift + "/report"));
  await dialog.getByRole("button", { name: "Close session", exact: true }).click();
  const response = await report;
  expect(response.status()).toBe(200);
  const { data } = await response.json();
  expect(data.session).toMatchObject({ id, status: "closed", closingAmount: 177, difference: 0 });
  expect(data.stats).toMatchObject({ movementCount: 78, payIns: 77, expectedCash: 177 });
  expect(data.events[0].type).toBe("opening_float");
  expect(data.events.slice(1).map((event: { id: string }) => event.id)).toEqual(ids);

  const paper = dialog.locator("[data-receipt]");
  await paper.locator("summary").click();
  await expect(paper.getByRole("listitem")).toHaveCount(78);
  await expect(paper.getByRole("listitem")).toContainText(["Opening float", ...reasons.slice().reverse()]);
  await expect(dialog.getByRole("button", { name: "Print report" })).toBeEnabled();
  await page.emulateMedia({ media: "print" });
  await expect(paper).toBeVisible();
  await expect(paper.locator("details")).toBeHidden();
  await expect(paper.getByText("Drawer matches", { exact: true })).toBeVisible();
  for (const [label, amount] of [["Cash in", "77.00"], ["Expected in drawer", "177.00"], ["Counted closing cash", "177.00"]]) {
    const value = paper.locator("dt").filter({ hasText: label }).locator("..").locator("dd");
    await expect(value).toBeVisible();
    await expect(value).toContainText(amount);
  }
});
