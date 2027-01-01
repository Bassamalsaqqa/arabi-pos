import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

// A real browser MediaStream carrying generated pixels exercises local decoding.
// This does not claim anything about physical lenses, permissions or lighting.
test("local camera reader decodes four formats and rearms only after removal", async ({ page, request, browserName }) => {
  test.skip(browserName !== "chromium", "Synthetic camera uses canvas captureStream in Chromium");
  test.setTimeout(90_000);
  const { session, headers } = await shop(request, "blank");
  const labels = [
    ["EAN13", "4006381333931"], ["EAN8", "96385074"], ["UPC", "036000291452"], ["CODE128", "BAK-001"],
  ];
  for (const [format, code] of labels) {
    const response = await request.post(base + "/products", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { name: format, ...(format === "CODE128" ? { sku: code } : { barcode: code }),
        unit: "piece", price: 2, trackStock: true, stockQty: 3 } });
    expect(response.status()).toBe(201);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript({ path: "node_modules/jsbarcode/dist/JsBarcode.all.min.js" });
  await page.addInitScript(() => {
    Object.defineProperty(window, "BarcodeDetector", { value: undefined });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => {
      const frame = document.createElement("canvas");
      frame.width = 960;
      frame.height = 540;
      const ctx = frame.getContext("2d")!;
      const stream = frame.captureStream(24);
      const data = document.documentElement.dataset;
      data.track = "live";
      const label = document.createElement("canvas");
      let lastCode: string | undefined;
      const draw = () => {
        if (!stream.active) {
          data.track = "ended";
          return;
        }
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, frame.width, frame.height);
        if (data.code) {
          if (lastCode !== data.code) {
            const drawCode = (window as unknown as { JsBarcode: (node: HTMLCanvasElement, code: string, options: object) => void }).JsBarcode;
            drawCode(label, data.code, { format: data.format, width: 4, height: 190, margin: 40, displayValue: false });
            lastCode = data.code;
          }
          ctx.drawImage(label, (960 - label.width) / 2, (540 - label.height) / 2);
        }
        data.frames = String(Number(data.frames ?? "0") + 1);
        requestAnimationFrame(draw);
      };
      draw();
      return stream;
    } });
  });
  await visit(page, session.token, "/stock-counts", "ar");
  await page.getByRole("button", { name: "جرد جديد", exact: true }).click();
  await page.getByRole("button", { name: "بدء الجرد" }).click();
  const html = page.locator("html");
  const camera = page.getByRole("button", { name: "مسح الباركود بالكاميرا" });
  await expect(camera).toBeVisible();
  expect(await html.getAttribute("data-track")).toBeNull();
  await camera.click();
  await expect(html).toHaveAttribute("data-track", "live");
  const item = (code: string) => page.locator('input[id^="count-"][aria-label*="' + code + '"]');
  const present = async ([format, code]: string[]) => html.evaluate((el, pair) => {
    el.dataset.format = pair[0];
    el.dataset.code = pair[1];
  }, [format, code]);
  for (const label of labels) {
    await present(label);
    await expect(item(label[1])).toHaveValue("1", { timeout: 8000 });
  }
  // Let the camera see a stationary label across multiple decoder samples.
  const stable = async () => {
    const first = Number(await html.getAttribute("data-frames"));
    await page.waitForFunction(n => Number(document.documentElement.dataset.frames) > n + 40, first);
  };
  await stable();
  await expect(item("BAK-001")).toHaveValue("1");
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/camera-ar.png" });
  await present(["", ""]);
  await stable();
  await present(labels[3]);
  await expect(item("BAK-001")).toHaveValue("2");
  await page.keyboard.press("Escape");
  await expect(html).toHaveAttribute("data-track", "ended");
  await expect(camera).toBeFocused();
  await expect(item("036000291452")).toHaveValue("1");
  const products = (await (await request.get(base + "/products", { headers })).json()).data;
  expect(products.map((item: { stockQty: number }) => item.stockQty)).toEqual([3, 3, 3, 3]);
});
