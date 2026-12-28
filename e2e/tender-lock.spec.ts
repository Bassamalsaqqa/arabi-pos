import { expect, test, type Page } from "@playwright/test";
import { visit } from "./shop";
import { pause, prepare } from "./till";

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { Object.defineProperty(navigator, "locks", { value: undefined }); });
});

const journal = (page: Page) => page.evaluate(() => Object.keys(localStorage)
  .filter(key => key.endsWith(".accepted") || key.endsWith(".pending") || key.includes(".cash-return."))
  .sort().map(key => [key, localStorage.getItem(key)]));

test("without Web Locks a pending sale blocks handback in both tabs until a definitive rejection", async ({ page, context, request }) => {
  const { session, post, product, stats } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });
  const peer = await context.newPage();
  const paused = pause();
  await page.route("**/api/v1/orders", async route => {
    await paused.gate;
    await route.continue();
  }, { times: 1 });
  const response = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
  try {
    await page.locator(".pos-action-primary").click();
    await expect.poll(() => journal(page)).toHaveLength(2);
    await visit(peer, session.token, "/pos");
    await expect(peer.getByRole("button", { name: "Retry the same sale" })).toBeEnabled();
    await expect(peer.locator(".till-grid")).toContainText("Out of stock");
    for (const tab of [page, peer]) {
      await expect(tab.locator(".till-amounts")).not.toContainText(/Return the full amount|Change to give/);
      await expect(tab.locator("#cash-received")).toBeDisabled();
    }
    expect((await journal(page)).some(([key]) => key?.endsWith(".pending"))).toBe(true);
  } finally { paused.release(); }
  expect((await response).status()).toBe(422);
  const state = async (tab: Page) => {
    if (await tab.getByRole("alertdialog").isVisible()) return "confirm";
    return await tab.getByText("Return the full amount", { exact: true }).isVisible() ? "return" : "waiting";
  };
  await expect.poll(async () => (await Promise.all([state(page), state(peer)])).sort()).toEqual(["confirm", "return"]);
  const winner = await page.getByRole("alertdialog").isVisible() ? peer : page;
  await expect(winner.locator(".till-amounts")).toContainText("10.00");
  await expect(winner.getByTestId("change-due")).toHaveCount(0);
  const marked = await journal(winner);
  expect(marked).toHaveLength(2);
  expect(marked.some(([key]) => key?.includes(".cash-return."))).toBe(true);
  await winner.reload();
  await expect(winner.getByRole("alertdialog")).toContainText("10.00");
  expect(await journal(winner)).toEqual(marked);
  await winner.getByRole("button", { name: "Cash returned" }).click();
  await expect(winner.locator("#cash-received")).toHaveValue("");
  expect(await journal(winner)).toEqual([]);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

test("without Web Locks or IndexedDB a sale stays intact and can be retried after reload", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  const saved = await journal(page);
  expect(saved).toHaveLength(1);
  await page.evaluate(() => { Object.defineProperty(window, "indexedDB", { value: undefined }); });
  await page.locator(".pos-action-primary").click();
  await expect(page.getByText(/Check browser storage before selling/)).toBeVisible();
  expect(await journal(page)).toEqual(saved);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  await page.reload();
  await expect(page.locator("#cash-received")).toHaveValue("10.00");
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  expect(await journal(page)).toEqual([]);
  expect(await stats()).toMatchObject({ orders: 1, totalSales: 3, expectedCash: 3 });
});

test("without Web Locks a queued checkout rechecks a handback claimed by another tab", async ({ page, context, request }) => {
  const { session, post, product, stats } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });

  // Load the duplicate up to catalogue verification before starting the timed wait.
  const peer = await context.newPage();
  const catalog = pause();
  await peer.route(url => url.pathname === "/api/v1/products", async route => {
    await catalog.gate;
    await route.continue();
  });
  await visit(peer, session.token, "/pos");
  await expect(peer.locator("#cash-received")).toHaveValue("10.00");

  // Delay delivery of this tab's open result. The peer can still use the real
  // database and claim the handback before this stale checkout is admitted.
  const gate = await page.evaluateHandle(() => {
    const open = indexedDB.open.bind(indexedDB);
    let resume: () => void;
    indexedDB.open = (...args) => {
      const request = open(...args);
      request.addEventListener("success", event => {
        event.stopImmediatePropagation();
        resume = () => request.dispatchEvent(new Event("success"));
        document.documentElement.dataset.waitingForAdmission = "true";
      }, { once: true });
      return request;
    };
    return () => resume();
  });
  let posts = 0;
  context.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/v1/orders")) posts++; });
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("html")).toHaveAttribute("data-waiting-for-admission", "true");
  catalog.release();
  try {
    await expect(peer.locator(".till-amounts")).toContainText("Return the full amount");
  } finally { await gate.evaluate(release => release()); }
  await expect(page.getByRole("alertdialog")).toContainText("Don’t return it twice");
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await expect(page.getByText(/Check browser storage before selling/)).toHaveCount(0);
  expect(posts).toBe(0);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});
