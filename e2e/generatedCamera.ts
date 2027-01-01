import type { Page } from "@playwright/test";

export async function generatedCamera(page: Page) {
  await page.addInitScript({ path: "node_modules/jsbarcode/dist/JsBarcode.all.min.js" });
  await page.addInitScript(() => {
    Object.defineProperty(window, "BarcodeDetector", { value: undefined });
    // Keep the fake on the navigator. WebKit can recreate the MediaDevices
    // wrapper and discard an override attached to the previous instance.
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => {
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
          const y = (540 - label.height) / 2;
          if (data.pair) {
            ctx.drawImage(label, 0, y);
            ctx.drawImage(label, 960 - label.width, y);
          } else ctx.drawImage(label, (960 - label.width) / 2, y);
        }
        data.frames = String(Number(data.frames ?? "0") + 1);
        requestAnimationFrame(draw);
      };
      draw();
      return stream;
    } } });
  });
}
