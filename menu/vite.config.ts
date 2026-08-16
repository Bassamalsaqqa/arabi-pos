import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { copyFileSync } from "node:fs";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname),
  plugins: [react(), { name: "shared-app-icons", closeBundle() { for (const file of ["favicon.ico", "favicon.svg", "app-icon.svg", "site.webmanifest", "social-preview.jpg"]) copyFileSync(resolve(__dirname, "../public", file), resolve(__dirname, "../dist-menu", file)); } }],
  build: { target: "es2020", outDir: resolve(__dirname, "../dist-menu"), emptyOutDir: true, sourcemap: false },
  server: { port: 8081, proxy: { "/api": "http://127.0.0.1:8000" } },
});
