import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { themeContrastRatio } from "@/utils/theme";

const pairs = [
  "text paper", "text canvas", "text well", "muted canvas", "muted paper", "muted well",
  "rail-text rail", "on-selected selected", "on-brand brand", "on-pay pay", "purple tint",
  "green mint", "warn honey", "red rose", "blue sky", "red paper", "red canvas",
];
const graphics = ["focus", "chart-1", "chart-2", "chart-3", "chart-4"];
const [light, dark] = readFileSync("src/assets/arabi/colors.css", "utf8").split(".dark {");

for (const [mode, css] of [["light", light], ["dark", dark]]) {
  const colors = Object.fromEntries(Array.from(css.matchAll(/--arabi-([\w-]+): ([^;]+);/g), m => [m[1], m[2]]));
  describe(mode + " Studio contrast", () => {
    it("keeps text, selected labels and status badges legible", () => {
      for (const pair of pairs) {
        const [ink, surface] = pair.split(" ");
        expect.soft(themeContrastRatio(colors[ink], colors[surface]), pair).toBeGreaterThanOrEqual(4.5);
      }
    });
    it("distinguishes keyboard focus and chart series from the page", () => {
      for (const ink of graphics) for (const surface of ["paper", "canvas"]) {
        expect.soft(themeContrastRatio(colors[ink], colors[surface]), ink + " on " + surface).toBeGreaterThanOrEqual(3);
      }
    });
  });
}
