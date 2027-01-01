import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { CountObservationLine, StockCount } from "../src/types";
import { base, shop, visit } from "./shop";

test.use({ trace: "off" }); // Batch bodies contain per-line retry keys.

async function sheet(page: Page, request: APIRequestContext, size = 40, locale: "ar" | "en" = "ar") {
  const ar = locale === "ar";
  const { session, headers } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).data;
  };
  await post("/categories", { name: "Shelf" });
  const rows = Array.from({ length: size }, (_, i) => ({
    name: "Item " + (101 + i), nameAr: "صنف " + (101 + i), category: "Shelf", barcode: String(70001 + i),
    price: 3, unit: "piece", trackStock: true, openingQty: 10,
  }));
  const { previewId } = await post("/products/import/preview", { rows });
  await post("/products/import/apply", { rows, previewId });
  const count: StockCount = await post("/stock-counts", { type: "full", name: "جرد الرف" });
  const url = base + "/stock-counts/" + count.id;
  await visit(page, session.token, "/stock-counts?count=" + count.id, locale);
  const inputs = page.getByRole("textbox", { name: ar ? /الفعلي.*صنف/ : /Counted.*Item/ });
  for (let shown = 40; shown < size; shown += 40) {
    await expect(inputs).toHaveCount(shown);
    await page.getByRole("button", { name: ar ? "عرض المزيد" : "Show more", exact: true }).click();
  }
  await expect(inputs).toHaveCount(size);
  const answers = rows.map((_, i) => i + 1);
  for (const [i, value] of answers.entries()) await inputs.nth(i).fill(String(value));
  const save = page.getByRole("button", { name: ar ? "حفظ العد" : "Save counts", exact: true });
  const submit = page.getByRole("button", { name: ar ? "إرسال للمراجعة" : "Submit for review", exact: true });
  await expect(save).toBeEnabled();

  async function otherCount(index: number, countedQuantity: number, revision = count.items[index].revision) {
    const { id, stockVersion } = count.items[index];
    const other = await request.patch(url + "/items/" + id + "?line=1", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { revision, stockVersion, countedQuantity, reviewVersion: count.reviewVersion },
    });
    expect(other.ok()).toBeTruthy();
  }

  async function verify(expected: (number | null)[] = answers, countedTwice = -1) {
    const response = await request.get(url, { headers });
    expect(response.ok()).toBeTruthy();
    const saved: StockCount = (await response.json()).data;
    expect(saved.status).toBe("counting");
    expect(saved.countedLines).toBe(expected.filter(n => n !== null).length);
    expect(saved.items).toMatchObject(count.items.map(({ id, revision }, i) => ({
      id, countedQuantity: expected[i], revision: revision + Number(expected[i] !== null) + Number(i === countedTwice), currentQuantity: 10,
    })));
  }
  const drafts = page.getByRole("main").getByRole("listitem").getByText(ar ? "بانتظار الحفظ" : "Unsaved", { exact: true });
  const filter = page.getByRole("main").getByRole("combobox");
  return { count, headers, otherCount, filter, route: "**/stock-counts/" + count.id + "/**", inputs, answers, drafts, save, submit, verify };
}

test("40 Arabic observations · Save to scanner enabled with 150 ms per PATCH", async ({ page, request }) => {
  const { route, save, submit, verify } = await sheet(page, request);
  let patches = 0;
  await page.route(route, async intercepted => {
    if (intercepted.request().method() === "PATCH") {
      patches++;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    await intercepted.continue();
  });

  // Measure in the browser so Playwright's assertion polling never adds to the sample.
  const sample = await save.evaluateHandle(button => {
    const scanner = document.querySelector<HTMLInputElement>("main [data-barcode]")!;
    const result = { elapsedMs: null as number | null };
    button.addEventListener("click", () => {
      const start = performance.now();
      const observer = new MutationObserver(() => {
        if (scanner.disabled) return;
        result.elapsedMs = Math.round(performance.now() - start);
        observer.disconnect();
      });
      observer.observe(scanner, { attributes: true, attributeFilter: ["disabled"] });
    }, { once: true, capture: true });
    return result;
  });
  await save.click();
  await expect(submit).toBeEnabled({ timeout: test.info().timeout });
  await expect(page.locator("main [data-barcode]")).toBeEnabled();
  const { elapsedMs } = await sample.jsonValue();
  console.log(JSON.stringify({ mode: "batch", lines: 40, delayMs: 150, patches, elapsedMs }));
  await verify();
  expect(elapsedMs).not.toBeNull();
  expect(patches).toBe(1);
});

async function revealConflict(page: Page, id: string, message: string) {
  const field = page.locator("#count-" + id);
  const row = page.getByRole("listitem").filter({ has: field });
  // Support either automatic reveal or an explicit jump out of the active filter.
  if (!await field.isVisible()) {
    const jump = page.getByRole("main").getByRole("button", { name: /عرض|إظهار|انتقل|مراجعة السطر|إعادة العد/ });
    await expect(jump).toBeInViewport();
    await jump.click();
  }
  const alert = row.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(message);
  await expect(row.getByRole("button", { name: "إعادة العد", exact: true })).toBeEnabled();
  await expect(field).toBeDisabled();
  return field;
}

test("Pending · stale row 21 acknowledges only 1–20, restores 21–40 and requires recount", async ({ page, request }) => {
  const { count, filter, otherCount, inputs, answers, drafts, save, submit, verify } = await sheet(page, request);
  await filter.selectOption("pending");
  await otherCount(20, 91);
  await save.click();
  await expect(save).toBeDisabled();
  const stale = await revealConflict(page, count.items[20].id, "أعد العد");
  await filter.selectOption("all");
  await expect(stale).toBeDisabled();
  await expect(drafts).toHaveCount(20);
  await page.reload();
  await filter.selectOption("dirty");
  await expect(inputs).toHaveCount(20);
  expect(await inputs.evaluateAll(nodes => nodes.map(node => [node.id, (node as HTMLInputElement).value])))
    .toEqual(count.items.slice(20).map((item, i) => ["count-" + item.id, String(i + 21)]));
  await expect(inputs.first()).toBeDisabled();
  await expect(save).toBeDisabled();
  await expect(submit).toBeDisabled();
  await verify(answers.map(n => n <= 20 ? n : n === 21 ? 91 : null));

  // Clearing the stale draft would remove its row from the unsaved-only view.
  await filter.selectOption("all");
  await page.getByRole("button", { name: "إعادة العد", exact: true }).click();
  await stale.fill("23");
  await save.click();
  await expect(submit).toBeEnabled();
  await verify(answers.map((n, i) => i === 20 ? 23 : n), 20);
});

test("search hides a rejected scan · reveal, recount and save the untouched suffix", async ({ page, request }) => {
  const { count, headers, save, submit, verify } = await sheet(page, request, 3);
  const row = count.items[1];
  const scanner = page.locator("main [data-barcode]");
  await scanner.fill(row.barcode!);
  await scanner.press("Enter");
  await expect(page.locator("#count-" + row.id)).toHaveValue("3");
  const changed = await request.patch(base + "/products/" + row.productId, { headers, data: { barcode: "80002" } });
  expect(changed.ok()).toBeTruthy();
  await scanner.fill(count.items[2].barcode!);
  await expect(page.locator("#count-" + row.id)).toHaveCount(0);
  await save.click();
  await expect(save).toBeDisabled();
  const field = await revealConflict(page, row.id, "لم يعد الرمز");
  await verify([1, null, null]);
  await page.getByRole("button", { name: "إعادة العد", exact: true }).click();
  await field.fill("8");
  await save.click();
  await expect(submit).toBeEnabled();
  await verify([1, 8, 3]);
});

// Drop a real committed response. Keep keyed bodies private even on assertion failure.
async function loseReply(page: Page, route: string, drop = 1) {
  const patches: string[][] = [];
  let lost = "";
  await page.route(route, async intercepted => {
    const req = intercepted.request();
    if (req.method() !== "PATCH") return intercepted.continue();
    const lines: (CountObservationLine & { key: string })[] | undefined = req.postDataJSON().lines;
    if (lines) expect(lines.every(line => !!line.key) && new Set(lines.map(line => line.key)).size === lines.length).toBeTruthy();
    patches.push(lines ? lines.map(line => line.itemId) : [new URL(req.url()).pathname.split("/").pop()!]);
    const body = JSON.stringify([req.url(), req.headers()["idempotency-key"], req.postData()]);
    if (patches.length === drop + 1) expect(body === lost, "same URL, inputs and retry keys").toBeTruthy();
    if (patches.length !== drop) return intercepted.continue();
    lost = body;
    const committed = await intercepted.fetch();
    expect(committed.ok()).toBeTruthy();
    await intercepted.abort("failed");
  });
  return patches;
}

test("a committed reply lost in transit leaves drafts available for exact retry", async ({ page, request }) => {
  const { route, drafts, save, submit, verify } = await sheet(page, request, 2);
  const patches = await loseReply(page, route);
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "لم يتأكد الحفظ" })).toBeVisible();
  await expect(drafts).toHaveCount(2);
  await verify([1, 2]);
  expect(patches).toHaveLength(1);
  await save.click();
  await expect(submit).toBeEnabled();
  expect(patches).toHaveLength(2);
  await verify();
});

test("101 edits · reload replays only the lost second batch before sending row 101 once", async ({ page, request }) => {
  const { count, route, answers, save, submit, verify } = await sheet(page, request, 101);
  const ids = count.items.map(item => item.id);
  const first = ids.slice(0, 50), second = ids.slice(50, 100);
  const patches = await loseReply(page, route, 2);
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "لم يتأكد الحفظ" })).toBeVisible();
  expect(patches).toEqual([first, second]);
  await verify([...answers.slice(0, 100), null]);

  await page.reload();
  await expect(submit).toBeDisabled();
  await expect(save).toBeEnabled();
  expect(patches).toEqual([first, second]);
  await save.click();
  await expect(submit).toBeEnabled();
  expect(patches).toEqual([first, second, second, [ids[100]]]);
  await verify();
});

for (const locale of ["ar", "en"] as const) {
  test("a newer count supersedes a lost reply and survives approval · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { count, headers, route, inputs, filter, save, submit, otherCount, verify } = await sheet(page, request, 2, locale);
    await inputs.first().fill("4");
    await filter.selectOption("dirty");
    const patches = await loseReply(page, route);
    await save.click();
    await expect(page.getByRole("alert").filter({ hasText: ar ? "لم يتأكد الحفظ" : "Save unconfirmed" })).toBeVisible();
    expect(patches).toHaveLength(1);
    await verify([4, 2]);
    await otherCount(0, 7, 1);
    await save.click();
    await expect(submit).toBeEnabled();
    const warning = page.locator('[role="alert"], [role="status"], [data-sonner-toast]')
      .filter({ hasText: ar ? "صنف 101" : "Item 101" }).filter({ hasText: /(^|[^0-9٠-٩])[7٧]([^0-9٠-٩]|$)/ });
    await expect(warning.first()).toBeVisible();
    await expect(page.getByText(ar ? "تم حفظ الكميات" : "Counts saved", { exact: true })).toHaveCount(0);
    expect(patches).toHaveLength(2);
    await verify([7, 2], 0);
    await filter.selectOption("all");
    await expect(inputs.first()).toHaveValue("7");
    await submit.click();
    const approve = { name: ar ? "اعتماد الجرد" : "Approve count", exact: true };
    await page.getByRole("button", approve).click();
    await page.getByRole("dialog").getByRole("button", approve).click();
    await expect(page.getByRole("main")).toContainText(ar ? "معتمد" : "Approved");
    const movements = await request.get(base + "/products/" + count.items[0].productId + "/stock-movements", { headers });
    expect(movements.ok()).toBeTruthy();
    expect((await movements.json()).data.filter((m: { referenceType: string }) => m.referenceType === "stock_count"))
      .toMatchObject([{ delta: -3, balanceAfter: 7 }]);
  });
}
