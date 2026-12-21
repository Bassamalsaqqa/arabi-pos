import { expect, test, type APIRequestContext } from "@playwright/test";
import { dictionaries } from "../src/i18n/dictionaries";
import { base, shop, visit } from "./shop";

async function openTill(request: APIRequestContext) {
  const { headers, session } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  return { session, drawer, post };
}

for (const locale of ["ar", "en"] as const) {
  const words = dictionaries[locale];

  test("Today offers all receipts, then an empty till leads to the POS · " + locale, async ({ page, request }) => {
    const { session } = await openTill(request);
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/orders", locale);
    const main = page.getByRole("main");
    const clear = main.getByRole("button", { name: words["history.clear"], exact: true });
    const showAll = main.getByRole("button", { name: words["history.showAll"], exact: true });
    await expect(main.getByRole("button", { name: words["common.today"], exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(main.getByText(words["history.none"], { exact: true })).toBeVisible();
    await expect(clear).toHaveCount(0);
    await showAll.click();
    await expect(main.getByRole("button", { name: words["history.all"], exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(main.getByText(words["history.empty"], { exact: true })).toBeVisible();
    await expect(showAll).toHaveCount(0);
    await expect(clear).toHaveCount(0);
    await main.getByRole("link", { name: words["history.openPos"], exact: true }).click();
    await expect(page).toHaveURL(/\/pos$/);
  });

  test("A closed drawer has one next step and restricted access has none · " + locale, async ({ page, request }) => {
    const { session } = await shop(request);
    const main = page.getByRole("main");
    const all = main.getByRole("button", { name: words["history.all"], exact: true });
    const empty = main.getByText(words["history.empty"], { exact: true });
    await visit(page, session.token, "/orders", locale);
    await all.click();
    await expect(empty).toBeVisible();
    await main.getByRole("link", { name: words["session.open"], exact: true }).click();
    await expect(page).toHaveURL(/\/cash-sessions$/);

    await page.route("**/api/v1/auth/me", async route => {
      const response = await route.fetch();
      const json = await response.json();
      json.data.access = { ...json.data.access, mode: "restricted", reason: "expired" };
      await route.fulfill({ response, json });
    });
    await page.goto("/orders");
    await expect(page.getByTestId("access-notice")).toContainText(words["access.paused"]);
    await all.click();
    await expect(empty).toBeVisible();
    await expect(main.locator('a[href="/pos"], a[href="/cash-sessions"]')).toHaveCount(0);
    await expect(main.getByRole("button", { name: words["history.clear"], exact: true })).toHaveCount(0);
  });
}

test("Date, search, status and report filters recover the sale with one reset", async ({ page, request }) => {
  const { session, drawer, post } = await openTill(request);
  const milk = await post("/products", { name: "Milk", nameAr: "حليب", price: 5, cost: 2, unit: "piece",
    trackStock: true, active: true, stockQty: 10 });
  const sale = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: milk.id, quantity: 1 }],
    payments: [{ method: "cash", amount: 5, tenderedAmount: 5, changeAmount: 0 }] });
  const words = dictionaries.ar;
  const main = page.getByRole("main");
  const button = (name: string) => main.getByRole("button", { name, exact: true });
  const receipt = main.getByText(sale.receiptNumber, { exact: true });
  const none = main.getByText(words["history.none"], { exact: true });
  const clear = button(words["history.clear"]);
  const showAll = button(words["history.showAll"]);
  const search = main.getByRole("searchbox");

  await visit(page, session.token, "/orders", "ar");
  await button(words["dates.custom"]).click();
  await main.getByLabel(words["dates.from"], { exact: true }).fill("2024-02-01");
  await main.getByLabel(words["dates.to"], { exact: true }).fill("2024-02-01");
  await expect(none).toBeVisible();
  await expect(clear).toHaveCount(0);
  await showAll.click();
  await expect(receipt).toBeVisible();

  await search.fill("missing-receipt");
  await expect(none).toBeVisible();
  await expect(showAll).toHaveCount(0);
  await clear.click();
  await expect(search).toHaveValue("");
  await expect(receipt).toBeVisible();

  await button(words["history.filters"]).click();
  await main.getByRole("combobox", { name: words["history.status"] }).click();
  await page.getByRole("option", { name: words["orders.status.voided"], exact: true }).click();
  await expect(none).toBeVisible();
  await expect(clear).toHaveCount(1);
  await clear.click();
  await expect(receipt).toBeVisible();

  await page.goto("/reports");
  await main.getByRole("link", { name: new RegExp(words["figures.cashBack"]) }).click();
  await expect(page).toHaveURL(/\/orders\?.*kind=return.*method=cash/);
  await expect(none).toBeVisible();
  await expect(clear).toHaveCount(1);
  await clear.click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(button(words["history.all"])).toHaveAttribute("aria-pressed", "true");
  await expect(receipt).toBeVisible();
  await expect(clear).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/reports$/);
});
