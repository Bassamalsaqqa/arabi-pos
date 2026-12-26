import { expect, test, type APIRequestContext, type Page, type Request } from "@playwright/test";
import { dictionaries } from "../src/i18n/dictionaries";
import type { Order } from "../src/types";
import { base, bearer, shop, visit } from "./shop";

type Locale = "ar" | "en";
const pending = "/cash-sessions/card-returns";
const labels = {
  ar: { refund: "إرجاع", all: /كلّ المتبقي/, confirm: "تأكيد المرتجع", reference: /رقم مرجع العملية/,
    void: "إلغاء الفاتورة", reason: "سبب الإلغاء", mistake: "فاتورة مكررة", confirmVoid: "تأكيد الإلغاء" },
  en: { refund: "Return", all: /All remaining/, confirm: "Confirm refund", reference: /Terminal reference/,
    void: "Void", reason: "Void reason", mistake: "Duplicate receipt", confirmVoid: "Confirm void" },
};

async function cardSale(request: APIRequestContext, amounts: number[]) {
  const { headers, session, login } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const result = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(result.ok(), await result.text()).toBeTruthy();
    return (await result.json()).data;
  };
  const get = async (path: string) => {
    const result = await request.get(base + path, { headers });
    expect(result.ok(), await result.text()).toBeTruthy();
    return (await result.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 100 });
  const category = await post("/categories", { name: "Dairy", nameAr: "ألبان" });
  const product = await post("/products", { name: "Milk", nameAr: "حليب", price: 10, cost: 4, unit: "piece",
    productType: "retail_item", modifierGroupIds: [], active: true, trackStock: true, stockQty: 2,
    lowStockThreshold: 1, categoryId: category.id });
  const payments = amounts.map((amount, index) => ({
    method: "card", amount, terminalConfirmed: true, terminalReference: "ORIG-" + (index + 1),
  }));
  const sale: Order = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: product.id, quantity: 1 }], payments });
  expect(sale.payments).toHaveLength(amounts.length);
  for (const { amount, terminalReference } of payments) {
    expect(sale.payments).toContainEqual(expect.objectContaining({ method: "card", amount, terminalReference }));
  }
  return { sale, session, login, get, headers };
}

function watchTill(page: Page) {
  const reservations: Request[] = [];
  const writes: Request[] = [];
  page.on("request", request => {
    if (request.method() !== "POST") return;
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/card-return")) reservations.push(request);
    if (/\/orders\/(refunds|[^/]+\/void)$/.test(path)) writes.push(request);
  });
  return { reservations, writes };
}

async function prepare(page: Page, token: string, locale: Locale, sale: Order, kind: "refund" | "void") {
  const text = labels[locale];
  await visit(page, token, "/orders", locale);
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  const row = page.locator("main li").filter({ hasText: sale.receiptNumber });
  await row.getByRole("button", { name: text[kind], exact: true }).click();
  const dialog = page.getByRole("dialog");
  if (kind === "refund") await dialog.getByRole("button", { name: text.all }).click();
  else await dialog.getByLabel(text.reason).fill(text.mistake);
  await expect(dialog.getByTestId("review-card-return")).toBeEnabled();
  await noTerminal(page, locale);
}

async function noTerminal(page: Page, locale: Locale) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { name: /تأكدت من|verified the refund|confirmed the reversal/ })).toHaveCount(0);
  await expect(dialog.getByLabel(labels[locale].reference)).toHaveCount(0);
  for (const name of [labels[locale].confirm, labels[locale].confirmVoid]) {
    await expect(dialog.getByRole("button", { name, exact: true, disabled: false })).toHaveCount(0);
  }
}

// Hold the actual POST so an optimistic terminal prompt cannot pass on a fast local API.
async function reserve(page: Page, locale: Locale, sale: Order, kind: "refund" | "void", status: 201 | 422) {
  const path = "/orders/" + sale.id + "/card-return";
  const matches = (request: Request) => request.method() === "POST" && request.url().endsWith(path);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**" + path, async route => {
    await gate;
    await route.continue();
  }, { times: 1 });
  const sent = page.waitForRequest(matches);
  const result = page.waitForResponse(response => matches(response.request()));
  try {
    await page.getByTestId("review-card-return").click();
    await sent;
    await noTerminal(page, locale);
  } finally {
    release();
  }
  const response = await result;
  const request = response.request();
  const key = request.headers()["idempotency-key"];
  expect(key).toMatch(/\S/);
  const { body } = request.postDataJSON();
  expect(request.postDataJSON()).toEqual({ kind, body });
  expect(body).toMatchObject({ expectedRegisterId: null });
  for (const field of ["terminalConfirmed", "terminalReference", "terminalReturns"]) expect(body).not.toHaveProperty(field);
  if (kind === "refund") {
    expect(body).toMatchObject({ originalOrderId: sale.id, cashSessionId: sale.cashSessionId, mode: "refund",
      refundMethod: "original", quoteId: expect.any(String), reasonCode: "changed_mind",
      lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }] });
  } else expect(body.reason).toBe(labels[locale].mistake);
  expect(response.status(), await response.text()).toBe(status);
  const json = await response.json();
  if (status === 422) {
    expect(json.error.fields.cardReturn).toBeTruthy();
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
    await noTerminal(page, locale);
  } else {
    expect(json.data).toMatchObject({ id: expect.any(String), orderId: sale.id, kind, replayed: false, cardCents: 1000, cashCents: 0 });
  }
  return { key, body, claim: json.data };
}

for (const locale of ["ar", "en"] as const) {
  test("only the reserving till can refund both cards on one receipt · " + locale, async ({ page, browser, baseURL, request }) => {
    const { sale, session, login, get } = await cardSale(request, [3.25, 6.75]);
    const otherLocale = locale === "ar" ? "en" : "ar";
    const second = await browser.newContext({ baseURL });
    try {
      const other = await second.newPage();
      const firstTill = watchTill(page);
      const secondTill = watchTill(other);
      await page.setViewportSize({ width: 360, height: 740 });
      // Both tills have a valid quote before either tries to reserve the receipt.
      await prepare(page, session.token, locale, sale, "refund");
      await prepare(other, (await login()).token, otherLocale, sale, "refund");
      expect(firstTill.reservations).toHaveLength(0);
      expect(secondTill.reservations).toHaveLength(0);
      const winner = await reserve(page, locale, sale, "refund", 201);
      const dialog = page.getByRole("dialog").filter({ has: page.getByRole("checkbox") });
      const checks = dialog.getByRole("checkbox");
      const refs = dialog.getByLabel(labels[locale].reference);
      const confirm = dialog.getByRole("button", { name: labels[locale].confirm, exact: true });
      await expect(checks).toHaveCount(2);
      await expect(refs).toHaveCount(2);
      await expect(confirm).toBeDisabled();
      const loser = await reserve(other, otherLocale, sale, "refund", 422);
      expect(loser.key).not.toBe(winner.key);
      expect(await get(pending)).toMatchObject([{ id: winner.claim.id, orderId: sale.id }]);
      expect(await get("/orders?kind=return")).toEqual([]);
      expect(firstTill.writes).toHaveLength(0);
      expect(secondTill.writes).toHaveLength(0);

      const cards = [...sale.payments].sort((a, b) => a.id.localeCompare(b.id));
      const proof = cards.map((card, index) => ({ paymentId: card.id, amountCents: Math.round(card.amount * 100),
        terminalConfirmed: true, terminalReference: "REV-" + (index + 1) }));
      const originals = dialog.getByText(/ORIG-[12]/);
      await expect(originals).toHaveCount(2);
      for (const [i, card] of cards.entries()) {
        await expect(originals.nth(i)).toBeVisible();
        await expect(originals.nth(i)).toContainText(card.terminalReference!);
        await expect(checks.nth(i)).toHaveAccessibleName(new RegExp(card.amount.toFixed(2).replace(".", "\\.")));
        await expect(checks.nth(i)).not.toBeChecked();
        await refs.nth(i).fill(proof[i].terminalReference);
        await expect(confirm).toBeDisabled();
        await checks.nth(i).check();
        if (i === 0) await expect(confirm).toBeDisabled();
      }
      await expect(confirm).toBeEnabled();
      expect(firstTill.writes).toHaveLength(0);
      const posted = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/orders/refunds"));
      await confirm.click();
      const response = await posted;
      expect(response.status(), await response.text()).toBe(201);
      expect(response.request().headers()["idempotency-key"]).toBe(winner.key);
      expect(response.request().postDataJSON()).toEqual({ ...winner.body, terminalConfirmed: true, terminalReturns: proof });
      const refund = (await response.json()).data;
      await expect(page.getByRole("dialog").filter({ hasText: refund.receiptNumber })).toBeVisible();
      await noTerminal(other, otherLocale);
      expect(secondTill.writes).toHaveLength(0);
      expect(firstTill.writes).toHaveLength(1);
      expect(firstTill.reservations).toHaveLength(1);
      expect(secondTill.reservations).toHaveLength(1);
      expect(await get(pending)).toEqual([]);
      const returns: Order[] = await get("/orders?kind=return");
      expect(returns).toHaveLength(1);
      expect(returns[0]).toMatchObject({ id: refund.id, refundOfOrderId: sale.id, originalReceiptNumber: sale.receiptNumber, total: -10 });
      expect(returns[0].payments).toHaveLength(2);
      for (const [i, card] of cards.entries()) {
        expect(returns[0].payments).toContainEqual(expect.objectContaining({
          method: "card", amount: -card.amount, terminalReference: proof[i].terminalReference,
        }));
      }
      const original: Order = await get("/orders/" + sale.id);
      expect(original).toMatchObject({ status: "refunded", refundedAmount: 10 });
      expect(original.payments).toHaveLength(2);
      expect(original.payments).toEqual(expect.arrayContaining(cards));
    } finally {
      await second.close();
    }
  });

  test("supervisor cancels a stopped single-card void before any payout · " + locale, async ({ page, request }) => {
    const { sale, session, login, get, headers } = await cardSale(request, [10]);
    const { reservations, writes } = watchTill(page);
    await prepare(page, session.token, locale, sale, "void");
    expect(reservations).toHaveLength(0);
    const { key, body, claim } = await reserve(page, locale, sale, "void", 201);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("checkbox")).toHaveAccessibleName(/10\.00/);
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: labels[locale].confirmVoid, exact: true })).toBeDisabled();
    await page.close();
    expect(reservations).toHaveLength(1);
    expect(writes).toHaveLength(0);

    const supervisor = bearer((await login()).token);
    const list = await request.get(base + pending, { headers: supervisor });
    expect(list.ok(), await list.text()).toBeTruthy();
    expect((await list.json()).data).toMatchObject([{ id: claim.id, orderId: sale.id, kind: "void", cardCents: 1000 }]);
    const resolved = await request.post(base + pending + "/" + claim.id + "/resolve", {
      headers: { ...supervisor, "Idempotency-Key": crypto.randomUUID() },
      data: { decision: "cancelled", reason: "Till stopped and terminal checked", stopped: true, verified: true, cardCents: 0, cashCents: 0 },
    });
    expect(resolved.status(), await resolved.text()).toBe(200);
    expect((await resolved.json()).data.resolutionId).toBeTruthy();
    expect(await get(pending)).toEqual([]);

    // A delayed submission from the original device must stay fenced after recovery.
    const late = await request.post(base + "/orders/" + sale.id + "/void", {
      headers: { ...headers, "Idempotency-Key": key }, data: { ...body, terminalConfirmed: true },
    });
    expect(late.status(), await late.text()).toBe(422);
    expect(await get("/orders")).toMatchObject([{ id: sale.id, status: "completed", total: 10, payments: sale.payments }]);
    expect(await get(pending)).toEqual([]);
  });

  test("review an impossible restock before any card instructions · " + locale, async ({ page, request }) => {
    const { sale, session, get, headers } = await cardSale(request, [10]);
    const { reservations, writes } = watchTill(page);
    const text = labels[locale];
    const noStock = locale === "ar" ? "لا يعاد للمخزون" : "Do not restock";
    const dialog = page.getByRole("dialog");
    await page.setViewportSize({ width: 375, height: 740 });
    await prepare(page, session.token, locale, sale, "refund");
    // The shelf changes after the first quote, before the cashier reserves the return.
    const fill = await request.post(base + "/products/" + sale.items[0].productId + "/stock-movements", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { reason: "restock", delta: 999999998 },
    });
    expect(fill.status(), await fill.text()).toBe(201);
    await dialog.getByTestId("review-card-return").click();
    await expect(dialog.getByRole("alert").filter({ hasText: noStock }).first()).toBeVisible();
    await noTerminal(page, locale);
    expect(reservations).toHaveLength(1);
    expect(await get(pending)).toEqual([]);

    const open = async (kind: "void" | "refund") => {
      await visit(page, session.token, "/orders", locale);
      await page.locator("main li").filter({ hasText: sale.receiptNumber })
        .getByRole("button", { name: text[kind], exact: true }).click();
    };
    await open("void");
    await expect(dialog.getByRole("alert")).toContainText(locale === "ar" ? "إرجاع" : "Return");
    await noTerminal(page, locale);
    await open("refund");
    await dialog.getByRole("button", { name: text.all }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: noStock }).first()).toBeVisible();
    await noTerminal(page, locale);
    await dialog.getByRole("combobox", { name: /حالة الصنف|Item disposition/ }).click();
    await page.getByRole("option", { name: noStock, exact: true }).click();
    await expect(dialog.getByTestId("review-card-return")).toBeEnabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await noTerminal(page, locale);
    expect(reservations).toHaveLength(1);
    expect(writes).toHaveLength(0);
    expect(await get(pending)).toEqual([]);
  });
}

async function cancelStopped(request: APIRequestContext, token: string, claimId: string) {
  const response = await request.post(base + pending + "/" + claimId + "/resolve", {
    headers: { ...bearer(token), "Idempotency-Key": crypto.randomUUID() },
    data: { decision: "cancelled", reason: "Stopped device, verified zero", stopped: true, verified: true, cardCents: 0, cashCents: 0 },
  });
  expect(response.status(), await response.text()).toBe(200);
}

for (const locale of ["ar", "en"] as const) {
  test("a mounted till cannot resume a cancelled card payout after a replacement refund · " + locale,
    async ({ page, browser, baseURL, request }) => {
      const t = dictionaries[locale];
      const { sale, session, login, get } = await cardSale(request, [10]);
      const first = watchTill(page);
      await page.setViewportSize({ width: 360, height: 740 });
      await prepare(page, session.token, locale, sale, "refund");
      const stopped = await reserve(page, locale, sale, "refund", 201);
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("checkbox")).toHaveAccessibleName(/10\.00/);
      // Keep the original component, key and tab mounted throughout supervisor recovery.
      const lifetime = await page.evaluateHandle(() => document);
      if (locale === "ar") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      else await page.context().setOffline(true);
      await noTerminal(page, locale);
      await expect(dialog).not.toContainText("10.00");

      const other = await browser.newContext({ baseURL });
      try {
        const second = await other.newPage();
        const supervisor = await login();
        const replacement = watchTill(second);
        await cancelStopped(other.request, supervisor.token, stopped.claim.id);
        await prepare(second, supervisor.token, locale, sale, "refund");
        const current = await reserve(second, locale, sale, "refund", 201);
        expect(current.key).not.toBe(stopped.key);
        expect(current.claim.id).not.toBe(stopped.claim.id);
        await second.getByRole("dialog").getByLabel(labels[locale].reference).fill("ONLY-PAYOUT");
        await second.getByRole("dialog").getByRole("checkbox").check();
        const posted = second.waitForResponse(r => r.url().endsWith("/orders/refunds") && r.request().method() === "POST");
        await second.getByRole("dialog").getByRole("button", { name: labels[locale].confirm, exact: true }).click();
        expect((await posted).status()).toBe(201);
        expect(replacement.writes).toHaveLength(1);

        const path = "/orders/" + sale.id + "/card-return/" + stopped.claim.id + "/check";
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const checks: Request[] = [];
        await page.route("**" + path, async route => {
          checks.push(route.request());
          await gate;
          await route.continue();
        });
        const result = page.waitForResponse(r => r.url().endsWith(path));
        try {
          await page.bringToFront();
          if (locale === "en") await page.context().setOffline(false);
          await page.evaluate(() => {
            window.dispatchEvent(new Event("pageshow"));
            window.dispatchEvent(new Event("focus"));
          });
          await expect.poll(() => checks.length).toBe(1);
          await expect(dialog.getByRole("status")).toContainText(t["approval.checkingReceipt"]);
          await noTerminal(page, locale);
          await expect(dialog).not.toContainText("10.00");
        } finally {
          release();
        }
        const response = await result;
        expect(response.status(), await response.text()).toBe(422);
        expect(response.request().headers()["idempotency-key"]).toBe(stopped.key);
        expect(response.request().postDataJSON()).toEqual({ kind: "refund", body: stopped.body });
        await expect(dialog.getByRole("alert")).toContainText(t["cardReturn.stopped"]);
        await noTerminal(page, locale);
        expect(await lifetime.evaluate(original => original === document)).toBe(true);
        expect(first.reservations).toHaveLength(1);
        expect(first.writes).toHaveLength(0);
        expect(checks).toHaveLength(1);
        expect(await get(pending)).toEqual([]);
        expect(await get("/orders?kind=return")).toMatchObject([
          { refundOfOrderId: sale.id, total: -10, payments: [{ terminalReference: "ONLY-PAYOUT" }] },
        ]);
      } finally {
        await other.close();
      }
    });
}

test("a failed resume check preserves an accepted void and only retries the check", async ({ page, request }) => {
  const { sale, session } = await cardSale(request, [10]);
  const till = watchTill(page);
  await prepare(page, session.token, "en", sale, "void");
  const { key, claim, body } = await reserve(page, "en", sale, "void", 201);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(labels.en.reference).fill("ALREADY-VOIDED");
  await dialog.getByRole("checkbox").check();
  const saved = () => page.evaluate(() => Object.entries(localStorage).filter(([name]) => name.endsWith(".tender")));
  const proof = await saved();
  expect(proof).toHaveLength(1);
  expect(proof[0][1]).toContain("ALREADY-VOIDED");
  const path = "/orders/" + sale.id + "/card-return/" + claim.id + "/check";
  await page.route("**" + path, route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.evaluate(() => document.dispatchEvent(new Event("freeze")));
  await noTerminal(page, "en");
  await page.evaluate(() => document.dispatchEvent(new Event("resume")));
  await expect(dialog.getByRole("alert")).toContainText(dictionaries.en["approval.cannotVerify"]);
  await noTerminal(page, "en");
  expect(await saved()).toEqual(proof);

  const checked = page.waitForResponse(r => r.url().endsWith(path));
  await dialog.getByRole("button", { name: dictionaries.en["common.retry"] }).click();
  expect((await checked).status()).toBe(200);
  await expect(dialog).toContainText(dictionaries.en["approval.verified"]);
  await expect(dialog).toContainText("ALREADY-VOIDED");
  await noTerminal(page, "en");
  expect(till.writes).toHaveLength(0);
  expect(till.reservations).toHaveLength(1);
  expect(await saved()).toEqual(proof);
  const posted = page.waitForResponse(r => r.url().endsWith("/orders/" + sale.id + "/void"));
  await dialog.getByRole("button", { name: dictionaries.en["cardReturn.void"], exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text()).toBe(200);
  expect(response.request().headers()["idempotency-key"]).toBe(key);
  expect(response.request().postDataJSON()).toEqual({ ...body, terminalConfirmed: true, terminalReference: "ALREADY-VOIDED" });
  expect(till.writes).toHaveLength(1);
});

test("a still-visible card prompt notices supervisor release without focus events", async ({ page, request }) => {
  test.setTimeout(45_000);
  const { sale, session, login } = await cardSale(request, [10]);
  const till = watchTill(page);
  await prepare(page, session.token, "ar", sale, "void");
  const { claim } = await reserve(page, "ar", sale, "void", 201);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox")).toBeVisible();
  await cancelStopped(request, (await login()).token, claim.id);
  await expect(dialog.getByRole("alert")).toContainText(dictionaries.ar["cardReturn.stopped"], { timeout: 17_000 });
  await noTerminal(page, "ar");
  expect(till.reservations).toHaveLength(1);
  expect(till.writes).toHaveLength(0);
});

test("interrupted split stays with the supervisor and preserves partial card proof", async ({ page, request }) => {
  const { sale, session, get } = await cardSale(request, [5, 5]);
  const till = watchTill(page);
  await prepare(page, session.token, "ar", sale, "refund");
  const { claim } = await reserve(page, "ar", sale, "refund", 201);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(labels.ar.reference).nth(0).fill("FIRST-PAID");
  await dialog.getByRole("checkbox").nth(0).check();
  await dialog.getByLabel(labels.ar.reference).nth(1).fill("SECOND-UNKNOWN");
  const path = "/orders/" + sale.id + "/card-return/" + claim.id + "/check";
  const checked = page.waitForResponse(r => r.url().endsWith(path));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await noTerminal(page, "ar");
  expect((await checked).status()).toBe(200);
  await expect(dialog).toContainText(dictionaries.ar["cardReturn.hint"]);
  await expect(dialog).toContainText("FIRST-PAID");
  await expect(dialog).toContainText("SECOND-UNKNOWN");
  await expect(dialog.getByText(/FIRST-PAID/).locator("..")).toContainText(dictionaries.ar["cardReturn.confirmed"]);
  await expect(dialog.getByText(/SECOND-UNKNOWN/).locator("..")).toContainText(dictionaries.ar["cardReturn.uncertain"]);
  await noTerminal(page, "ar");
  const records = await page.evaluate(() => Object.entries(localStorage).filter(([name]) => name.endsWith(".tender")));
  expect(records).toHaveLength(1);
  expect(JSON.parse(records[0][1]).operation.body.terminalReturns).toEqual([
    { paymentId: claim.cardDestinations[0].paymentId, amountCents: 500, terminalReference: "FIRST-PAID", terminalConfirmed: true },
  ]);
  expect(till.writes).toHaveLength(0);
  expect(await get(pending)).toMatchObject([{ id: claim.id }]);
});

test("a successful check from before a second interruption cannot reopen the terminal", async ({ page, request }) => {
  const { sale, session, login } = await cardSale(request, [10]);
  const till = watchTill(page);
  await prepare(page, session.token, "en", sale, "refund");
  const { claim } = await reserve(page, "en", sale, "refund", 201);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox")).toBeVisible();
  const path = "/orders/" + sale.id + "/card-return/" + claim.id + "/check";
  const resume = dialog.getByRole("button", { name: /I checked the terminal and drawer/ });
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(resume).toBeVisible();
  await noTerminal(page, "en");
  await resume.click();
  await expect(dialog.getByRole("checkbox")).toBeVisible();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let captured = false;
  let finished = false;
  await page.route("**" + path, async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    captured = true;
    await gate;
    await route.fulfill({ response });
    finished = true;
  }, { times: 1 });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => captured).toBe(true);
    await noTerminal(page, "en");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await cancelStopped(request, (await login()).token, claim.id);
    const newer = page.waitForResponse(r => r.url().endsWith(path) && r.status() === 422);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await newer;
    await expect(dialog.getByRole("alert")).toContainText(dictionaries.en["cardReturn.stopped"]);
  } finally {
    release();
  }
  await expect.poll(() => finished).toBe(true);
  await expect(dialog.getByRole("alert")).toContainText(dictionaries.en["cardReturn.stopped"]);
  await expect(resume).toHaveCount(0);
  await noTerminal(page, "en");
  expect(till.reservations).toHaveLength(1);
  expect(till.writes).toHaveLength(0);
});
