import { expect, test, type Locator } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function checkLayout(paper: Locator, iso: string, timeZone: string) {
  const stamp = paper.locator("time");
  await expect(stamp).toBeVisible();
  await expect(stamp).toHaveAttribute("datetime", iso);
  await expect(stamp).toHaveCSS("direction", "ltr");
  await expect(stamp).toHaveCSS("unicode-bidi", "isolate");
  const instant = new Date(iso);
  const day = instant.toLocaleDateString("en-GB", { timeZone });
  const clock = instant.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
  await expect(stamp).toHaveText(day + ", " + clock);
  await expect(paper.locator("dd > bdi").filter({ hasText: /^Shop Owner$/ })).toBeVisible();
  const fits = await paper.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const time = el.querySelector("time")!;
    const singleLine = time.getBoundingClientRect().height <= parseFloat(getComputedStyle(time).lineHeight) + 1;
    const contained = Array.from(el.querySelectorAll("dt, dd, time, bdi, td")).every(node => {
      const box = node.getBoundingClientRect();
      return box.left >= rect.left - 1 && box.right <= rect.right + 1 && box.bottom <= rect.bottom + 1;
    });
    return singleLine && contained && el.scrollWidth <= el.clientWidth + 1;
  });
  expect(fits).toBe(true);
}

for (const locale of ["ar", "en"] as const) {
  for (const width of ["58mm", "80mm"] as const) {
    test(`sale, refund and payment copies in ${locale} fit a phone and ${width} paper`, async ({ page, request }) => {
      test.setTimeout(60_000);
      const ar = locale === "ar";
      const { session, headers } = await shop(request, "blank");
      const post = async (path: string, data: object, key = crypto.randomUUID()) => {
        const result = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": key }, data });
        expect(result.ok(), await result.text()).toBeTruthy();
        return (await result.json()).data;
      };
      const settingsUrl = base + "/store/settings";
      const settings = (await (await request.get(settingsUrl, { headers })).json()).data;
      const save = async () => {
        const saved = await request.patch(settingsUrl, { headers, data: { settings } });
        expect(saved.ok(), await saved.text()).toBeTruthy();
      };
      Object.assign(settings.receipt, { paperWidth: width, enabled: true, autoPrint: false, includeCashier: true });
      settings.localization.timezone = "Asia/Hebron";
      await save();
      const drawer = await post("/cash-sessions", { openingFloat: 100 });
      const product = await post("/products", { name: "Cheese", nameAr: "جبنة", price: 5, cost: 2, unit: "kg",
        trackStock: true, active: true, stockQty: 10 });
      const terminal = "TERM-003-" + "A".repeat(40);
      const sale = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: product.id, quantity: 2 }],
        orderDiscount: { type: "fixed", value: 1, reasonCode: "promotion" },
        payments: [{ method: "card", amount: 9, terminalConfirmed: true, terminalReference: terminal }] });
      const input = { originalOrderId: sale.id, cashSessionId: drawer.id, mode: "refund", reasonCode: "changed_mind",
        lines: [{ orderItemId: sale.items[0].id, quantity: 0.2, disposition: "restock" }], refundMethod: "original" };
      const quote = await post("/orders/refunds/quote", input);
      const key = crypto.randomUUID();
      const body = { ...input, quoteId: quote.quoteId, expectedRegisterId: null };
      await post("/orders/" + sale.id + "/card-return", { kind: "refund", body }, key);
      const refund = await post("/orders/refunds", { ...body, terminalConfirmed: true, terminalReference: "REV-003" }, key);
      const buyer = await post("/customers", { name: "ليلى | Leila " + "B".repeat(32), paymentTermsDays: 0 });
      const account = "/customers/" + buyer.id;
      const opening = await post(account + "/opening-balance", { amount: 20, effectiveDate: "2025-01-02", note: "Sheet 8" });
      const paid = await post(account + "/payments", { method: "cash", amount: 8.25, cashSessionId: drawer.id });

      Object.assign(settings.profile, { storeName: "New shop", storeNameAr: "الفرع الجديد" });
      const rejected = await request.patch(settingsUrl, {
        headers, data: { settings: { ...settings, localization: { ...settings.localization, timezone: "UTC" } } },
      });
      expect(rejected.status()).toBe(422);
      expect((await rejected.json()).error.fields["settings.localization.timezone"]).toBeTruthy();
      await save();
      // Emulate an older installation where the current zone differs from the receipt snapshots.
      await page.route("**/api/v1/store", async route => {
        const response = await route.fetch();
        const json = await response.json();
        json.data.settings.localization.timezone = "UTC";
        await route.fulfill({ response, json });
      });
      await page.setViewportSize({ width: 320, height: 568 });
      await page.addInitScript(() => { window.print = () => { document.body.dataset.printRequested = "yes"; }; });
      await visit(page, session.token, "/orders", locale);
      // UTC and the API's Hebron business day can disagree around midnight.
      await page.getByRole("button", { name: ar ? "كل الفترات" : "All dates", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const paper = dialog.locator("[data-receipt]");
      const copy = ar ? "نسخة مكررة" : "Duplicate copy";
      const branch = ar ? "رام الله" : "Ramallah";
      const print = dialog.getByRole("button", { name: ar ? "طباعة الإيصال" : "Print receipt", exact: true });

      async function checkRefund() {
        const money = new Intl.NumberFormat(ar ? "ar-PS" : "en-US", { style: "currency", currency: "ILS", numberingSystem: "latn" });
        await expect(paper.getByRole("columnheader", { name: ar ? "صافي المرتجع" : "Net refund", exact: true })).toBeVisible();
        await expect(paper.locator("tbody")).not.toContainText("5.00");
        await expect(paper.locator("tbody td").nth(1)).toHaveText(ar ? "200 غ" : "200 g");
        await expect(paper.locator("tbody td").last()).toHaveText(money.format(0.9));
        await expect(paper.getByText(ar ? "المجموع" : "Subtotal", { exact: true })).toHaveCount(0);
        const total = paper.getByText(ar ? "إجمالي المرتجع" : "Refund total", { exact: true });
        await expect(total.locator("..").locator("dd")).toHaveText(money.format(-0.9));
        const card = paper.locator("dl > div").filter({ hasText: "REV-003" });
        await expect(card.locator("dt")).toContainText(ar ? "بطاقة" : "Card");
        await expect(card.locator("dd")).toHaveText(money.format(-0.9));
        await expect(paper.locator("dd bdi").filter({ hasText: sale.receiptNumber })).toBeVisible();
      }

      async function checkCopy(kind: "sale" | "refund" | "payment", title: string, iso: string) {
        await expect(dialog).toHaveAccessibleName(title);
        await expect(dialog.getByText(title, { exact: true }).and(dialog.locator(":visible"))).toHaveCount(1);
        await expect(paper).toHaveAttribute("data-receipt", width);
        await expect(paper.getByText(branch, { exact: true })).toBeVisible();
        await expect(paper.getByText(copy, { exact: true })).toBeVisible();
        await expect(print).toBeInViewport({ ratio: 1 });
        await checkLayout(paper, iso, "Asia/Hebron");
        if (kind === "refund") await checkRefund();
        expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await page.emulateMedia({ media: "print" });
        await expect(paper.locator("time")).toBeHidden();
        await page.emulateMedia({ media: "screen" });
        if (kind !== "payment") {
          await expect(print).toBeDisabled();
          await dialog.getByRole("combobox", { name: /Reprint reason|سبب إعادة الطباعة/ }).click();
          await page.getByRole("option", { name: /Printer failure|تعطل الطابعة/ }).click();
        }
        const file = process.env.POS_EVIDENCE_DIR && `${process.env.POS_EVIDENCE_DIR}/${kind}-copy-${locale}-${width}`;
        if (file) await page.screenshot({ path: file + ".png", animations: "disabled" });
        const audited = page.waitForResponse(r => r.url().endsWith("/reprints") && r.request().method() === "POST");
        await print.click();
        expect((await audited).ok()).toBeTruthy();
        await expect(page.locator("body")).toHaveAttribute("data-print-requested", "yes");
        await page.emulateMedia({ media: "print" });
        await expect(paper.getByText(title, { exact: true })).toBeVisible();
        await expect(paper.getByText(copy, { exact: true })).toBeVisible();
        await checkLayout(paper, iso, "Asia/Hebron");
        if (kind === "refund") await checkRefund();
        const mm = await paper.evaluate(el => el.getBoundingClientRect().width * 25.4 / 96);
        expect(Math.abs(mm - parseInt(width, 10))).toBeLessThan(0.3);
        expect(await paper.evaluate(el => el.parentElement!.scrollHeight - el.parentElement!.clientHeight)).toBeLessThanOrEqual(1);
        if (file) await page.pdf({ width, height: "300mm", path: file + ".pdf" });
        await page.evaluate(() => {
          delete document.body.dataset.printRequested;
          window.dispatchEvent(new Event("afterprint"));
        });
        await expect(paper.locator("time")).toBeHidden();
        await page.emulateMedia({ media: "screen" });
        await dialog.locator("[data-popup-close]").click();
        await expect(dialog).toHaveCount(0);
      }

      await page.getByText(sale.receiptNumber, { exact: true }).click();
      await expect(paper.locator("dt bdi")).toHaveText(terminal);
      await checkCopy("sale", ar ? "إيصال بيع" : "Sale receipt", sale.createdAt);
      await page.getByText(refund.receiptNumber, { exact: true }).click();
      await checkCopy("refund", ar ? "إيصال مرتجع" : "Refund receipt", refund.createdAt);

      // Simulate an older opening snapshot alongside an unmodified new payment.
      const legacy = width === "58mm";
      await page.route("**" + account, async route => {
        const response = await route.fetch();
        const json = await response.json();
        const entry = json.data.movements.find((m: { id: string }) => m.id === opening.id);
        entry.branchName = legacy ? "Original branch" : null;
        delete entry.branchNameAr;
        delete entry.branchTimezone;
        await route.fulfill({ response, json });
      });
      await page.goto("/customer-debts?customer=" + buyer.id);
      await page.getByRole("button", { name: opening.referenceNumber }).click();
      await expect(paper.getByText(legacy ? "Original branch" : ar ? "الفرع الجديد" : "New shop", { exact: true })).toBeVisible();
      await expect(paper).toContainText("2025-01-02");
      await expect(paper).toContainText("Sheet 8");
      await checkLayout(paper, opening.createdAt, "UTC");
      await dialog.locator("[data-popup-close]").click();
      await expect(dialog).toHaveCount(0);
      await page.getByRole("button", { name: paid.referenceNumber }).click();
      await expect(paper).toContainText(buyer.name);
      await expect(paper).toContainText("11.75");
      await checkCopy("payment", ar ? "إيصال السداد" : "Payment receipt", paid.createdAt);
    });
  }
}
