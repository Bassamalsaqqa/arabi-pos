import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  webServer: {
    command: "npm run build:menu && npm run preview -- --config menu/vite.config.ts --host 127.0.0.1 --port 4174 --strictPort",
    env: { VITE_DEV_API_PROXY: "http://127.0.0.1:8001" },
    url: "http://127.0.0.1:4174",
    reuseExistingServer: false,
  },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: process.env.E2E_VIDEO === "1" ? "retain-on-failure" : "off",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        channel: process.env.CI ? undefined : "chrome",
        launchOptions: { chromiumSandbox: true },
      },
    },
    ...(process.env.E2E_WEBKIT === "1" ? [{
      name: "webkit",
      testMatch: /keypad\.spec\.ts$/,
      use: devices["Desktop Safari"],
    }] : []),
  ],
});
