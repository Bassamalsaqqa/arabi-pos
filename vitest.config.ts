import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    env: { VITE_APP_ENV: "test", VITE_API_MODE: "mock" },
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
