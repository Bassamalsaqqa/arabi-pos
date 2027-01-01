import { expect, test, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

// Record suffix to the first render frame containing the expected new value.
// The wall clock also includes the automation driver and emulated keystrokes.
async function observe(page: Page, counting: boolean) {
  await page.addInitScript(count => {
    const samples: number[] = [];
    const commits: number[] = [];
    let begin = 0;
    window.addEventListener("keydown", event => {
      if (event.key === "F9" && !begin) begin = performance.now();
      if (!begin) return;
      if (!["Tab", "Enter"].includes(event.key)) return;
      const start = performance.now();
      const expected = samples.length + 1;
      // Keep the frame metric intact. Separately time the first task checkpoint
      // with the appended line, including synchronous cart and layout work.
      const list = !count && document.querySelector(".till-lines");
      if (list) {
        const observer = new MutationObserver(() => {
          if (list.querySelectorAll("article").length !== expected) return;
          commits.push(performance.now() - start);
          observer.disconnect();
        });
        observer.observe(list, { childList: true, subtree: true });
      }
      const check = () => {
        const total = count
          ? [...document.querySelectorAll<HTMLInputElement>('input[id^="count-"]')].reduce((sum, el) => sum + Number(el.value), 0)
          : document.querySelectorAll(".till-lines article").length;
        if (total !== expected) return void requestAnimationFrame(check);
        samples.push(performance.now() - start);
        performance.mark("feedback-" + expected, { detail: { samples, commits, elapsed: performance.now() - begin } });
      };
      requestAnimationFrame(check);
    }, true);
  }, counting);
}

async function series(page: Page, codes: string[], counting: boolean) {
  for (const [i, code] of codes.entries()) {
    await page.keyboard.press("F9");
    await page.keyboard.type(code);
    await page.keyboard.press(i % 2 ? "Enter" : "Tab");
    await page.waitForFunction(n => performance.getEntriesByName("feedback-" + n).length, i + 1, { timeout: 4000 });
  }
  const { samples, commits, elapsed } = await page.evaluate(n =>
    (performance.getEntriesByName("feedback-" + n)[0] as PerformanceMark).detail, codes.length);
  function percentiles(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b);
    const p = (q: number) => Math.round(sorted[Math.ceil(values.length * q) - 1] * 10) / 10;
    return { p50: p(.5), p95: p(.95) };
  }
  if (!counting) expect(commits).toHaveLength(codes.length);
  console.log("SCAN", counting ? "count" : "ticket", JSON.stringify({
    n: samples.length, ...percentiles(samples), ms: Math.round(elapsed),
    ...(counting ? {} : { dom: percentiles(commits) }),
  }));
}

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  test("100 counted pieces survive alternating suffixes and reload · " + locale, async ({ page, request }) => {
    test.setTimeout(90_000);
    const { session, headers } = await shop(request, "blank");
    for (const [barcode, name] of [["000510", "Milk"], ["000511", "Water"]]) {
      const response = await request.post(base + "/products", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
        data: { name, barcode, unit: "piece", trackStock: true, price: 3, stockQty: 10 } });
      expect(response.status()).toBe(201);
    }
    await page.setViewportSize({ width: 768, height: 1024 });
    await observe(page, true);
    await visit(page, session.token, "/stock-counts", locale);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button(ar ? "جرد جديد" : "New count").click();
    await button(ar ? "بدء الجرد" : "Start count").click();
    const scanner = page.locator("main [data-barcode]");
    await scanner.focus();
    await series(page, Array.from({ length: 100 }, (_, i) => i < 30 || i % 2 ? "000510" : "000511"), true);
    await expect(scanner).toBeFocused();
    for (const [label, quantity] of [[/Milk/, "65"], [/Water/, "35"]] as const) {
      await expect(page.getByRole("textbox", { name: label })).toHaveValue(quantity);
    }
    await button(ar ? "حفظ العد" : "Save counts").click();
    await expect(button(ar ? "إرسال للمراجعة" : "Submit for review")).toBeEnabled();
    await page.reload();
    await expect(page.getByRole("textbox", { name: /Milk/ })).toHaveValue("65");
    await expect(page.getByRole("textbox", { name: /Water/ })).toHaveValue("35");
    const products = (await (await request.get(base + "/products", { headers })).json()).data;
    expect(products).toMatchObject([{ stockQty: 10 }, { stockQty: 10 }]);
  });

  test("30 scanned lines need no clicks and do not post the ticket · " + locale, async ({ page, request }) => {
    test.setTimeout(90_000);
    const { session, headers } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.status()).toBe(201);
    };
    await post("/cash-sessions", { openingFloat: 0 });
    const codes = Array.from({ length: 30 }, (_, index) => "0000" + (index + 10));
    for (const barcode of codes) await post("/products", { name: "Bread " + barcode, nameAr: "كعك " + barcode, barcode,
      price: 2, cost: 1, unit: "piece", trackStock: true, stockQty: 10 });
    await page.setViewportSize({ width: 1024, height: 600 });
    await observe(page, false);
    await visit(page, session.token, "/pos", locale);
    await expect(page.locator(".till-grid > div > button:first-child").first()).toBeEnabled();
    await series(page, codes, false);
    await expect(page.locator(".till-lines article")).toHaveCount(30);
    await expect(page.locator(".till-amounts")).toContainText("60.00");
    await page.reload();
    await expect(page.locator(".till-lines article")).toHaveCount(codes.length);
    await expect(page.locator(".till-amounts")).toContainText("60.00");
    const products = (await (await request.get(base + "/products", { headers })).json()).data;
    expect(products.map((item: { stockQty: number }) => item.stockQty)).toEqual(codes.map(() => 10));
    expect((await (await request.get(base + "/orders", { headers })).json()).data).toEqual([]);
  });
}
