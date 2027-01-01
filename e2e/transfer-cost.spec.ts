import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";
import type { InventoryTransfer, Product, StockMovement } from "../src/types";
import { base, bearer, shop, visit } from "./shop";

const goods = [
  { barcode: "004101", name: "Lemon", nameAr: "ليمون", cost: null },
  { barcode: "004102", name: "Mint", nameAr: "نعناع", cost: 0 },
  { barcode: "004103", name: "Orange", nameAr: "برتقال", cost: 1.25 },
] as const;

for (const locale of ["ar", "en"] as const) {
  test("source unit cost survives receipt and physical return · " + locale, async ({ page, request }) => {
    test.setTimeout(60_000);
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { adminHeaders, tenant, session, login, headers: source } = await shop(request, "blank");

    async function api<T>(headers: Record<string, string>, path: string, data?: object, method = data ? "POST" : "GET"): Promise<T> {
      const result = await request.fetch(base + path, {
        method, data, headers: data ? { ...headers, "Idempotency-Key": crypto.randomUUID() } : headers,
      });
      expect(result.ok(), method + " " + path + " HTTP " + result.status()).toBeTruthy();
      return (await result.json()).data;
    }

    const branch = await api<{ id: string }>(adminHeaders, "/admin/tenants/" + tenant.id + "/stores", {
      name: "Nablus", nameAr: "نابلس", preset: "blank",
    });
    const receiver = await api<{ token: string }>(bearer((await login()).token), "/auth/select-store", { storeId: branch.id });
    const destination = bearer(receiver.token);
    const movements = (headers: Record<string, string>, id: string) =>
      api<StockMovement[]>(headers, "/products/" + id + "/stock-movements");
    const pairs: { barcode: string; cost: number | null; out: Product; incoming: Product }[] = [];
    for (const { barcode, name, nameAr, cost } of goods) {
      const product = { barcode, name, nameAr, unit: "piece", trackStock: true };
      const out = await api<Product>(source, "/products", { ...product, price: 12, cost: 2.5, stockQty: 10 });
      const incoming = await api<Product>(destination, "/products", { ...product, price: 8, cost: 4, stockQty: 2 });
      expect(incoming).toMatchObject({ barcode, price: 8, cost: 4, stockQty: 2 });
      pairs.push({ barcode, cost, out, incoming });
    }

    const draft = await api<InventoryTransfer>(source, "/inventory-transfers", {
      destinationStoreId: branch.id, items: pairs.map(({ out }) => ({ productId: out.id, quantity: 5 })),
    });
    const path = "/inventory-transfers/" + draft.id;
    const view = "/inventory-transfers?transfer=" + draft.id;
    for (const { out, cost } of pairs) {
      expect(draft.items.find(item => item.sourceProductId === out.id)).toMatchObject({ unitCostSnapshot: 2.5 });
      expect(await api(source, "/products/" + out.id, { cost, expectedCost: 250 }, "PATCH")).toMatchObject({ cost, stockQty: 10 });
    }

    const main = page.getByRole("main");
    const dialog = page.getByRole("dialog");
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    const money = new Intl.NumberFormat(ar ? "ar-PS" : "en-US", { style: "currency", currency: "ILS", numberingSystem: "latn" });

    async function visibleCost(row: Locator, cost: number | null) {
      const label = ar ? "تكلفة الوحدة في الفرع المرسل" : "Source unit cost";
      const value = cost === null ? (ar ? "غير معروفة" : "Unknown") : money.format(cost);
      const field = row.getByText(label + " " + value, { exact: true });
      await expect(field).toBeVisible();
      const amount = field.getByText(value, { exact: true });
      await expect(amount).toBeVisible();
      await field.scrollIntoViewIfNeeded();
      await expect(field).toBeInViewport({ ratio: 0.99 });
    }

    async function visibleLines(stage: string) {
      await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
      for (const { barcode, name, nameAr, cost } of goods) {
        const row = main.getByRole("listitem").filter({ has: page.getByText(barcode, { exact: true }) });
        await expect(row.getByText(ar ? nameAr : name, { exact: true })).toBeVisible();
        await visibleCost(row, cost);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      if (process.env.POS_EVIDENCE_DIR) {
        await main.locator("ul").filter({ hasText: goods[0].barcode }).screenshot({
          path: process.env.POS_EVIDENCE_DIR + "/transfer-cost-" + stage + "-" + locale + ".png",
        });
      }
    }

    await visit(page, session.token, view, locale);
    await button(ar ? "إرسال المخزون" : "Dispatch stock").click();
    await dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm", exact: true }).click();
    await expect(main).toContainText(ar ? "قيد النقل" : "In transit");
    await visibleLines("sent");
    for (const { out, cost } of pairs) {
      const expectedCost = cost == null ? null : Math.round(cost * 100);
      expect(await api(source, "/products/" + out.id, { cost: 9, expectedCost }, "PATCH")).toMatchObject({ cost: 9, stockQty: 5 });
    }

    async function checkStage(stage: "sent" | "received" | "rejected" | "returned") {
      const returned = stage === "returned";
      const received = stage === "sent" ? 0 : 3;
      const record = await api<InventoryTransfer>(returned ? source : destination, path);
      expect(record.status).toBe(returned ? "resolved" : received ? "partially_received" : "sent");
      expect(record.items).toHaveLength(pairs.length);
      expect(record.receipts).toHaveLength(received ? 1 : 0);
      for (const { barcode, out, incoming, cost } of pairs) {
        const item = record.items.find(line => line.sourceProductId === out.id);
        expect(item, stage + " " + barcode).toMatchObject({
          barcode, destinationProductId: incoming.id, unitCostSnapshot: cost, sentQuantity: 5, receivedQuantity: received,
          rejectedQuantity: stage === "rejected" ? 2 : 0, returnedQuantity: returned ? 2 : 0,
          inTransitQuantity: returned ? 0 : 5 - received,
        });
        const lookup = "/products/find-by-code?code=" + barcode;
        expect(await api(destination, lookup)).toEqual({ ...incoming, stockQty: 2 + received });
        expect(await api(source, lookup)).toMatchObject({ id: out.id, price: 12, cost: 9, stockQty: returned ? 7 : 5 });
        const inbound = await movements(destination, incoming.id);
        const outbound = await movements(source, out.id);
        // Each product has one opening movement. A rejection must post nothing.
        expect(inbound).toHaveLength(received ? 2 : 1);
        expect(outbound).toHaveLength(returned ? 3 : 2);
        expect(outbound.find(m => m.reason === "transfer_out")).toMatchObject({
          referenceId: draft.id, delta: -5, balanceAfter: 5, unitCostSnapshot: cost,
        });
        if (received) expect(inbound.find(m => m.reason === "transfer_in")).toMatchObject({
          referenceId: record.receipts[0].id, delta: 3, balanceAfter: 5, unitCostSnapshot: cost,
        });
        if (returned) {
          const event = record.resolutions.find(r => r.itemId === item?.id && r.action === "returned");
          expect(event).toMatchObject({ fromRejected: true, quantity: 2 });
          expect(outbound.find(m => m.reason === "transfer_return")).toMatchObject({
            referenceId: event?.id, delta: 2, balanceAfter: 7, unitCostSnapshot: cost,
          });
        }
      }
      return record;
    }

    await checkStage("sent");
    await visit(page, receiver.token, view, locale);
    await button(ar ? "استلام المخزون" : "Receive stock").click();
    const confirmDelivery = button(ar ? "تأكيد الاستلام" : "Confirm delivery");
    await expect(confirmDelivery).toBeVisible();
    await visibleLines("receiving");
    for (const { barcode } of goods) {
      await main.getByRole("textbox", { name: new RegExp(barcode) }).fill(ar ? "٣" : "3");
    }
    await confirmDelivery.click();
    await expect(main).toContainText(ar ? "استلام جزئي" : "Partly received");
    let current = await checkStage("received");
    for (const action of ["rejected", "returned"] as const) {
      const returning = action === "returned";
      for (const item of current.items) {
        current = await api<InventoryTransfer>(returning ? source : destination, path + "/resolutions", {
          expectedRevision: current.revision, itemId: item.id, action, fromRejected: returning,
          quantity: 2, reason: returning ? "Back on shelf" : "Wrong pack",
        });
      }
      current = await checkStage(action);
    }
    await visit(page, session.token, view, locale);
    await expect(main).toContainText(ar ? "تمت التسوية" : "Resolved");
    await visibleLines("returned");

    for (const inbound of [true, false]) {
      await visit(page, inbound ? receiver.token : session.token, "/products", locale);
      const reasons = inbound ? [ar ? "تحويل وارد" : "Transfer in"]
        : [ar ? "تحويل صادر" : "Transfer out", ar ? "عاد إلى الفرع المرسل" : "Returned to source"];
      for (const { barcode, cost, out, incoming } of pairs) {
        await main.getByRole("button", { name: new RegExp((ar ? "إجراءات" : "Actions") + ".*" + barcode) }).click();
        await page.getByRole("menuitem", { name: ar ? "سجل الحركة" : "Stock history" }).click();
        for (const reason of reasons) {
          const row = dialog.locator("ol > li").filter({ has: page.getByText(reason, { exact: true }) });
          await visibleCost(row, cost);
        }
        const download = page.waitForEvent("download");
        await dialog.getByRole("button", { name: ar ? "تنزيل CSV" : "Download CSV" }).click();
        const file = await download;
        const product = inbound ? incoming : out;
        expect(file.suggestedFilename()).toBe("movements-" + product.storeId + "-" + product.id + ".csv");
        const csv = await readFile(await file.path(), "utf8");
        const lines = csv.split("\r\n").slice(1).filter(line => line.includes(",transfer_"));
        expect(lines).toHaveLength(reasons.length);
        for (const line of lines) {
          expect(line).toContain("," + product.storeId + "," + product.id + ",");
          expect(line).toContain(cost == null ? ",,,,unknown," : "," + cost.toFixed(2) + ",,,unit,");
        }
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      }
    }
  });
}
