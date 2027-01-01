import { expect, it } from "vitest";
import { resolveScan } from "@/utils/resolveScan";

const water = { barcode: "00123456", sku: "00123456", active: true };
const tea = { barcode: "123456", sku: "Tea-1", active: false };

it("resolves the same exact identifier from camera, Arabic entry and scanner suffixes", () => {
  expect(resolveScan([water, tea], "٠٠١٢٣٤٥٦\t")).toBe(water);
  expect(resolveScan([water, tea], "00123456")).toBe(water);
  expect(resolveScan([water, tea], "123456\r")).toBe(tea);
  expect(resolveScan([water, tea], " TEA-١ ")).toBe(tea);
  expect(resolveScan([tea], "tea1")).toBeUndefined();
  expect(resolveScan([water], "1234")).toBeUndefined();
  expect(resolveScan([{}], " ")).toBeUndefined();
});

it("does not silently choose an active product over another owner of the same code", () => {
  expect(resolveScan([water, { ...tea, sku: water.barcode }], water.sku)).toBe("ambiguous");
});
