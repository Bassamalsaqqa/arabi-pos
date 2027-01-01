import { defineConfig, devices } from "@playwright/test";
import { origins } from "./scripts/e2e-fixture.mjs";

const { pos, api, menu } = origins();

export default defineConfig({
  testDir: "./e2e",
  webServer: process.env.E2E_PORTS ? undefined : {
    command: "npm run build:menu && npm run preview -- --config menu/vite.config.ts --host 127.0.0.1 --port 4174 --strictPort",
    env: { VITE_DEV_API_PROXY: api },
    url: menu,
    reuseExistingServer: false,
  },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: pos,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: process.env.E2E_VIDEO === "1" ? "retain-on-failure" : "off",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // On GitHub's Ubuntu runners, installed Chrome has an AppArmor profile for sandboxing.
        channel: process.env.CI && process.env.GITHUB_ACTIONS !== "true" ? undefined : "chrome",
        launchOptions: { chromiumSandbox: true },
      },
    },
    ...(process.env.E2E_WEBKIT === "1" ? [{
      name: "webkit",
      testMatch: /(?:keypad|till-readability|field-audit|product-quantities|menu|camera-scan|shop-scanning|stock-counts|transfers|purchase-cost)\.spec\.ts$/,
      use: devices["Desktop Safari"],
    }] : []),
  ],
});
