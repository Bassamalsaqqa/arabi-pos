import JsBarcode from "jsbarcode";
import { afterEach, expect, it, vi } from "vitest";
import { localReader } from "./localReader";

// Generate bars with a separate encoder. JsBarcode supports a plain object
// target for raw encodings, omitted from its browser-only type declarations.
function bars(format: string, code: string) {
  const output = { encodings: [] as { data: string }[] };
  JsBarcode(output as unknown as SVGElement, code, { format, displayValue: false, flat: true });
  return "0".repeat(16) + output.encodings.map(part => part.data).join("") + "0".repeat(16);
}

function scan(bits: string, dark = 0, light = 255) {
  const width = bits.length * 3;
  const data = new Uint8ClampedArray(width * 96 * 4).fill(255);
  for (let i = 0; i < data.length; i += 4) {
    data.fill(bits[Math.floor((i / 4 % width) / 3)] === "1" ? dark : light, i, i + 3);
  }
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage, getImageData: () => ({ data }),
  } as unknown as CanvasRenderingContext2D);
  const video = { videoWidth: width, videoHeight: 480 } as HTMLVideoElement;
  const results = localReader()(video);
  expect(drawImage).toHaveBeenCalledWith(video, 0, 192, width, 96, 0, 0, width, 96);
  return results;
}

afterEach(() => vi.restoreAllMocks());

it.each([
  ["EAN13", "5901234123457"],
  ["EAN8", "01234565"],
  ["UPC", "036000291452"],
  ["CODE128", "000147Z"],
])("reads a synthetic %s label with the bundled decoder", (format, code) => {
  expect(scan(bars(format, code))).toEqual([code]);
});

it("reports adjacent labels instead of returning only the first code", () => {
  expect(scan(bars("CODE128", "001") + bars("EAN8", "01234565"))).toEqual(["001", "01234565"]);
});

it("ignores a blank frame", () => {
  expect(scan("0".repeat(100))).toEqual([]);
});

it("documents identical UPC-A and leading-zero EAN-13 bars without rewriting Code 128", () => {
  const upc = "036000291452";
  const ean = "0" + upc;
  expect(bars("EAN13", ean)).toBe(bars("UPC", upc));
  expect(scan(bars("EAN13", ean))).toEqual([upc]);
  expect(scan(bars("CODE128", ean))).toEqual([ean]);
});

it("reads dim and washed-out labels, ignores glare and flags identical adjacent labels", () => {
  const bits = bars("EAN8", "01234565");
  expect(scan(bits, 8, 104)).toEqual(["01234565"]);
  expect(scan(bits, 140, 245)).toEqual(["01234565"]);
  expect(scan(bits, 250, 255)).toEqual([]);
  expect(scan(bits + bits)).toEqual(["01234565", "01234565"]);
});
