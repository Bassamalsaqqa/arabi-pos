import { expect, test, type APIRequestContext } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, shop, visit } from "./shop";

async function stock(request: APIRequestContext) {
  const { session, headers, owner } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const cash = await post("/cash-sessions", { openingFloat: 0 });
  const product = await post("/products", { name: "Milk", nameAr: "حليب", barcode: "000510", unit: "piece",
    trackStock: true, price: 3, stockQty: 10 });
  const sell = (quantity: number) => post("/orders", { cashSessionId: cash.id,
    items: [{ productId: product.id, quantity, modifiers: [] }],
    payments: [{ method: "cash", amount: quantity * 3, tenderedAmount: quantity * 3, changeAmount: 0 }] });
  return { session, sell, post, headers, product, owner };
}

for (const [locale, width] of [["ar", 320], ["en", 1280], ["en", 320]] as const) {
  const variant = locale === "en" && width === 320 ? "en-320" : locale;
  test("a physical count preserves sales on both sides of the observation · " + variant, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width, height: width === 320 ? 568 : 720 });
    const { session, sell, headers } = await stock(request);
    await visit(page, session.token, "/stock-counts", locale);
    const button = (label: string) => page.getByRole("button", { name: label, exact: true });
    const check = async (label: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + label + "-" + variant + ".png" });
      expect(await accessibilityFailures(page)).toEqual([]);
    };
    await button(ar ? "جرد جديد" : "New count").click({ timeout: 5000 });
    await button(ar ? "بدء الجرد" : "Start count").click();
    const quantity = page.getByRole("textbox", { name: ar ? /الفعلي.*حليب/ : /Counted.*Milk/ });
    const submit = button(ar ? "إرسال للمراجعة" : "Submit for review");
    await expect(quantity).toHaveValue("");
    await expect(submit).toBeDisabled();
    await sell(2);
    await quantity.fill("٨");
    const save = button(ar ? "حفظ العد" : "Save counts");
    await save.click();
    await expect(page.getByRole("alert")).toContainText(ar ? "أعد العد" : "Count again");
    await expect(submit).toBeDisabled();
    const scanner = page.locator("main [data-barcode]");
    if (width === 320) {
      // Refocus the scanner as soon as Recount unlocks the row, before the next paint.
      await quantity.evaluate(field => {
        const observer = new MutationObserver(() => {
          if (field.matches(":disabled")) return;
          observer.disconnect();
          document.querySelector<HTMLInputElement>("main [data-barcode]")!.focus();
        });
        observer.observe(field, { attributes: true, attributeFilter: ["disabled"] });
      });
    }
    await button(ar ? "إعادة العد" : "Recount").click();
    await expect(quantity).toHaveValue("");
    if (width === 320) await page.evaluate(() => new Promise(requestAnimationFrame));
    else await scanner.focus();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("F9");
      await page.keyboard.type("000510");
      await page.keyboard.press("Enter");
    }
    await expect(quantity).toHaveValue("8");
    await expect(scanner).toBeFocused();
    await expect(scanner).toBeInViewport({ ratio: 1 });
    const checkFooter = async (saving: boolean) => {
      const last = saving ? button(ar ? "جارٍ التحميل…" : "Loading…") : save;
      const clear = button(ar ? "مسح المسودات" : "Clear drafts");
      await expect(submit).toBeDisabled();
      await expect(last).toBeEnabled({ enabled: !saving });
      const boxes = await Promise.all([clear, submit, last].map(async control => {
        await expect(control).toBeInViewport({ ratio: 1 });
        return control.evaluate(el => {
          const { top, bottom, left, right } = el.getBoundingClientRect();
          return { top, bottom, left, right };
        });
      }));
      const tops = boxes.map(box => box.top);
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
      boxes.sort((a, b) => a.left - b.left);
      for (const [i, box] of boxes.entries()) {
        expect(box.left).toBeGreaterThanOrEqual(i ? boxes[i - 1].right : 0);
        expect(box.bottom - box.top).toBeGreaterThanOrEqual(44);
        expect(box.bottom).toBeLessThanOrEqual(568);
      }
      await expect(quantity).toBeInViewport({ ratio: 1 });
      const fieldBottom = await quantity.evaluate(el => el.getBoundingClientRect().bottom);
      const footerTop = await submit.evaluate(el => el.closest(".sticky")!.getBoundingClientRect().top);
      expect(fieldBottom + 3).toBeLessThanOrEqual(footerTop);
    };
    if (width === 320) await checkFooter(false);
    await check("count");
    if (width === 320) {
      // Keep the real PATCH pending while measuring the loading label.
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      await page.route("**/stock-counts/*/items/*?line=1", async route => {
        await pending;
        await route.continue();
      }, { times: 1 });
      try {
        await save.click();
        await checkFooter(true);
      } finally { release(); }
    } else await save.click();
    await expect(submit).toBeEnabled();
    if (width === 320) await expect(submit).toBeInViewport({ ratio: 1 });
    await page.reload();
    await expect(quantity).toHaveValue("8");
    await expect(submit).toBeEnabled();
    await submit.click();
    await sell(1);
    await page.reload();
    const approve = button(ar ? "اعتماد الجرد" : "Approve count");
    await expect(approve).toBeVisible();
    await check("review-count");
    await approve.click();
    await page.getByRole("dialog").getByRole("button", { name: ar ? "اعتماد الجرد" : "Approve count" }).click();
    await expect(page.getByRole("main")).toContainText(ar ? "معتمد" : "Approved");
    const lookup = await request.get(base + "/products/find-by-code?code=000510", { headers });
    expect((await lookup.json()).data.stockQty).toBe(7);
    await expect(page.getByRole("main").getByText("7", { exact: true })).toBeVisible();
    await check("approved-count");
  });
}

test("empty means uncounted, a confirmed zero posts once, and cancellation leaves the shelf alone", async ({ page, request }) => {
  const { session, post, headers, product } = await stock(request);
  const count = await post("/stock-counts", { type: "cycle", name: "Back shelf", productIds: [product.id] });
  await visit(page, session.token, "/stock-counts?count=" + count.id);
  const quantity = page.getByRole("textbox", { name: /Counted.*Milk/ });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const submit = button("Submit for review");
  await expect(quantity).toHaveValue("");
  await expect(submit).toBeDisabled();
  await quantity.fill("0.125");
  await expect(button("Save counts")).toBeDisabled();
  await quantity.fill("0");
  await page.route("**/stock-counts/*/items/*?line=1", async route => {
    const saved = await route.fetch();
    expect(saved.ok()).toBeTruthy();
    await route.abort("failed");
  }, { times: 1 });
  await button("Save counts").click();
  await expect(page.getByRole("alert").filter({ hasText: /unconfirmed/ })).toBeVisible();
  await button("Save counts").click();
  await submit.click();
  await button("Approve count").click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve count" }).click();
  await expect(page.getByRole("main")).toContainText("Approved");
  const movements = await request.get(base + "/products/" + product.id + "/stock-movements", { headers });
  expect((await movements.json()).data.filter((m: { referenceType: string }) => m.referenceType === "stock_count")).toMatchObject([{ delta: -10, balanceAfter: 0 }]);
  const next = await post("/stock-counts", { type: "full", name: "Cancelled" });
  await page.goto("/stock-counts?count=" + next.id);
  await button("Cancel count").click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel count" }).click();
  await expect(quantity).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("Cancelled");
});

test("a scan cannot follow a reassigned code to the wrong count line", async ({ page, request }) => {
  const { post, product, headers, session } = await stock(request);
  const count = await post("/stock-counts", { type: "cycle", name: "Drinks", productIds: [product.id] });
  await visit(page, session.token, "/stock-counts?count=" + count.id);
  const scanner = page.locator("main [data-barcode]");
  await scanner.fill("000510");
  await scanner.press("Enter");
  const entered = page.getByRole("textbox", { name: /Counted.*Milk/ });
  await expect(entered).toHaveValue("1");
  expect((await request.patch(base + "/products/" + product.id, { headers, data: { barcode: "000520" } })).ok()).toBeTruthy();
  await post("/products", { name: "Other milk", barcode: "000510", price: 3, unit: "piece", trackStock: true, stockQty: 10 });
  await page.getByRole("button", { name: "Save counts" }).click();
  await expect(page.getByRole("main")).toContainText("Scan no longer identifies this item");
  await expect(entered).toBeDisabled();
  await page.getByRole("button", { name: "Recount" }).click();
  await expect(entered).toHaveValue("");
  await scanner.fill("000520");
  await scanner.press("Enter");
  await expect(entered).toHaveValue("1");
  await page.getByRole("button", { name: "Save counts" }).click();
  await expect(page.getByRole("button", { name: "Submit for review" })).toBeEnabled();
});

test("a returned item remains visible after tracking was disabled at zero", async ({ page, request }) => {
  const { post, sell, headers, session, product } = await stock(request);
  const sale = await sell(10);
  const disabled = await request.patch(base + "/products/" + product.id, { headers, data: { trackStock: false } });
  expect(disabled.ok()).toBeTruthy();
  const input = { originalOrderId: sale.id, cashSessionId: sale.cashSessionId,
    lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }],
    refundMethod: "cash", reasonCode: "changed_mind", mode: "refund" };
  const quote = await post("/orders/refunds/quote", input);
  await post("/orders/refunds", { ...input, quoteId: quote.quoteId });
  await visit(page, session.token, "/products");
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "Milk" });
  await expect(row).toContainText("1");
  await page.getByRole("button", { name: /^Milk/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Units awaiting tracking");
  const toggle = dialog.getByRole("switch", { name: "Track stock" });
  await expect(toggle).toBeEnabled();
  await toggle.click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /Adjust stock.*Milk.*1/ })).toBeVisible();
  const result = await request.get(base + "/products/find-by-code?code=000510", { headers });
  expect((await result.json()).data).toMatchObject({ stockQty: 1, trackStock: true });
});

for (const locale of ["ar", "en"] as const) {
  test("a manager resolves a local draft before approving the cashier’s submitted count · " + locale, async ({ request, page, browser }) => {
    const ar = locale === "ar";
    const { post, headers, product, owner } = await stock(request);
    async function employee(username: string, role: "manager" | "cashier") {
      const password = "staff-count-8828";
      await post("/users", { name: username, username, role, password });
      return post("/auth/login", { companyCode: owner.companyCode, username, password });
    }
    const manager = await employee("lead", "manager");
    const cashier = await employee("counter", "cashier");
    const count = await post("/stock-counts", { type: "cycle", name: "Milk audit", productIds: [product.id] });
    const path = "/stock-counts?count=" + count.id;
    const counter = await browser.newPage({ viewport: { width: 360, height: 740 } });
    const quantity = { name: ar ? /الفعلي.*حليب/ : /Counted.*Milk/ };
    const approve = { name: ar ? "اعتماد الجرد" : "Approve count", exact: true };
    const cancel = { name: ar ? "إلغاء الجرد" : "Cancel count", exact: true };
    try {
      await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1280, height: 720 });
      await visit(page, manager.token, path, locale);
      await page.getByRole("textbox", quantity).fill("5");
      if (ar) await page.getByRole("main").getByRole("combobox").selectOption("pending");
      await visit(counter, cashier.token, path, locale);
      await expect(counter.getByRole("button", cancel)).toHaveCount(0);
      await counter.getByRole("textbox", quantity).fill("٨");
      await counter.getByRole("button", { name: ar ? "حفظ العد" : "Save counts" }).click();
      await counter.getByRole("button", { name: ar ? "إرسال للمراجعة" : "Submit for review" }).click();
      await expect(counter.getByRole("main")).toContainText(ar ? "للمراجعة" : "In review");
      await expect(counter.getByRole("button", approve)).toHaveCount(0);
      await page.getByRole("button", { name: ar ? "تحديث الجرد" : "Refresh count" }).click();
      await expect(page.getByRole("button", approve)).toBeDisabled();
      const discard = { name: ar ? "مسح المسودات" : "Clear drafts", exact: true };
      const line = page.getByRole("main").getByRole("listitem").filter({ hasText: "000510" });
      await expect(line).toBeVisible();
      const draft = line.getByText(ar ? "مسودتك" : "Your draft", { exact: true }).locator("..").locator("dd");
      await expect(draft).toHaveText("5");
      await page.reload();
      await expect(draft).toHaveText("5");
      await expect(page.getByRole("button", approve)).toBeDisabled();
      await expect(page.getByRole("button", cancel)).toHaveCount(0);
      await expect(line.getByText(ar ? "الفرق" : "Difference", { exact: true }).locator("..").locator("dd")).toHaveText("-2");
      await expect(line.getByText(ar ? "الفعلي" : "Counted", { exact: true }).locator("..").locator("dd")).toHaveText("8");
      await page.getByRole("button", discard).click();
      await page.getByRole("dialog").getByRole("button", discard).click();
      await expect(draft).toHaveCount(0);
      await expect(page.getByRole("button", approve)).toBeEnabled();
      await expect(page.getByRole("button", cancel)).toBeEnabled();
      expect(await page.evaluate(() => Object.keys(sessionStorage).filter(k => k.includes("pos.count.")))).toEqual([]);
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/manager-review-" + locale + ".png" });
      await page.getByRole("button", approve).click();
      await page.getByRole("dialog").getByRole("button", approve).click();
      await expect(page.getByRole("main")).toContainText(ar ? "معتمد" : "Approved");
      const movements = await request.get(base + "/products/" + product.id + "/stock-movements", { headers });
      expect((await movements.json()).data.filter((m: { referenceType: string }) => m.referenceType === "stock_count"))
        .toMatchObject([{ delta: -2, balanceAfter: 8 }]);
    } finally { await counter.close(); }
  });
}

test.describe("enlarged count entry", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });
  for (const locale of ["ar", "en"] as const) {
    test("keeps the item and total together · " + locale, async ({ page, request }) => {
      const ar = locale === "ar";
      const { post, product, session } = await stock(request);
      const count = await post("/stock-counts", { type: "cycle", name: "Shelf", productIds: [product.id] });
      await visit(page, session.token, "/stock-counts?count=" + count.id, locale);
      const scanner = page.locator("main [data-barcode]");
      await expect(page.locator("[data-scan-ready]")).toHaveAttribute("data-scan-ready", "true");
      await page.evaluate(async () => {
        document.documentElement.style.fontSize = "200%";
        await document.fonts.ready;
      });
      const quantity = page.getByRole("textbox", { name: ar ? /الفعلي.*حليب/ : /Counted.*Milk/ });
      const save = page.getByRole("button", { name: ar ? "حفظ العد" : "Save counts" });
      const checkLayout = async (step: string) => {
        if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + step + "-" + locale + ".png" });
        expect(await page.getByRole("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await expect(save).toBeInViewport({ ratio: 1 });
      };
      await scanner.fill("000510");
      await scanner.press("Enter");
      await expect(quantity).toHaveValue("1");
      await checkLayout("each");
      await page.getByRole("button", { name: "+1", exact: true }).tap();
      await expect(quantity).toHaveValue("2");
      await page.getByRole("button", { name: ar ? "تراجع" : "Undo", exact: true }).tap();
      await expect(quantity).toHaveValue("1");
      await page.getByRole("button", { name: ar ? "إدخال المجموع" : "Enter total" }).tap();
      await scanner.fill("000510");
      await scanner.press("Enter");
      await expect(quantity).toBeFocused();
      await quantity.fill("٨");
      const line = page.getByRole("main").getByRole("listitem").filter({ hasText: "000510" });
      const name = line.getByText(ar ? "حليب" : "Milk", { exact: true });
      await checkLayout("total");
      for (const control of [name, quantity]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        expect(await control.evaluate(el => {
          const rect = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 2));
        })).toBeTruthy();
      }
      await quantity.press("Enter");
      await expect(scanner).toBeFocused();
      await save.tap();
      await expect(page.getByRole("button", { name: ar ? "إرسال للمراجعة" : "Submit for review" })).toBeEnabled();
      await page.reload();
      await expect(quantity).toHaveValue("8");
    });
  }
});
