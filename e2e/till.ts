import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

export async function prepare(request: APIRequestContext, page: Page, autoPrint = false) {
  const { headers, session, login, owner } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Beverages" });
  const product = await post("/products", { name: "Still water", price: 3, cost: 1, unit: "piece", barcode: "003300",
    productType: "retail_item", modifierGroupIds: [], active: true, trackStock: true, stockQty: 1,
    lowStockThreshold: 1, categoryId: category.id });
  if (autoPrint) {
    const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
    settings.receipt.autoPrint = true;
    const saved = await request.patch(base + "/store/settings", { data: { settings }, headers });
    expect(saved.ok()).toBeTruthy();
  }
  await visit(page, session.token, "/pos");
  await expect(page.locator(".pos-canvas > [role=status]")).toHaveCount(0);
  await page.getByRole("button", { name: /^Still water/ }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(1);
  const stats = async () => (await (await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers })).json()).data;
  return { session, headers, product, stats, post, login, owner, drawer };
}

export function pause() {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  return { gate, release };
}
