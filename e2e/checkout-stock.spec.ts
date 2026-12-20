import { expect, test } from "@playwright/test";
import { base, bearer, visit } from "./shop";
import { prepare } from "./till";

test("the second till sells the last unit and immediately stops offering it without reloading the catalogue", async ({
  request, page, browser, baseURL,
}) => {
  const { owner, product, post, stats, headers } = await prepare(request, page);
  await post("/products/" + product.id + "/stock-movements", { delta: 1, reason: "restock" });
  const other = await browser.newContext({ baseURL });
  try {
    const second = await other.newPage();
    const stations = [page, second];
    const reloads: string[] = [];
    for (const [i, station] of stations.entries()) {
      const employee = { username: "seller" + i, password: "cashier-example-975" };
      await post("/users", { ...employee, name: "Cashier " + i, role: "cashier" });
      const register = await post("/registers", { name: "Till " + i, code: "T" + i });
      const login = await post("/auth/login", { ...employee, companyCode: owner.companyCode });
      const selected = await request.post(base + "/registers/select", {
        headers: bearer(login.token), data: { registerId: register.id },
      });
      expect(selected.ok(), await selected.text()).toBeTruthy();
      const initial = station.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/products" && r.request().method() === "GET");
      await visit(station, login.token, "/pos");
      expect((await (await initial).json()).data).toContainEqual(expect.objectContaining({ id: product.id, stockQty: 2 }));
      await station.getByRole("button", { name: /^Still water/ }).click();
      await station.locator("#cash-received").fill("3");
      station.on("request", r => {
        if (r.method() === "GET" && new URL(r.url()).pathname === "/api/v1/products") reloads.push(r.url());
      });
    }

    for (const station of stations) {
      const posted = station.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
      await station.locator(".pos-action-primary").click();
      expect((await posted).status()).toBe(201);
      await expect(station.locator("[data-receipt]")).toBeVisible();
      await station.keyboard.press("Escape");
      await expect(station.getByRole("dialog")).toBeHidden();
      if (station === page) {
        const firstWater = page.getByRole("button", { name: /^Still water/ });
        await expect(firstWater).toBeEnabled();
        await expect(firstWater).toContainText("Low stock · 1");
      }
    }
    expect(await stats()).toMatchObject({ orders: 2, totalSales: 6, expectedCash: 6 });
    const lookup = await request.get(base + "/products/find-by-code?code=003300", { headers });
    expect((await lookup.json()).data).toMatchObject({ id: product.id, stockQty: 0 });
    const water = second.getByRole("button", { name: /^Still water/ });
    await expect(water).toContainText("Out of stock");
    await expect(water).toBeDisabled();
    expect(reloads).toEqual([]);
  } finally {
    await other.close();
  }
});
