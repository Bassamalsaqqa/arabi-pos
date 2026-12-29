import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname),
  plugins: [react(), {
    name: "shared-app-assets",
    closeBundle() {
      const output = resolve(__dirname, "../dist-menu");
      mkdirSync(resolve(output, "brand"), { recursive: true });
      for (const file of ["favicon.ico", "favicon.svg", "app-icon.svg", "site.webmanifest", "social-preview.jpg",
        "IBMPlexSansArabic-OFL.txt", "Manrope-OFL.txt", "brand/apple-touch-icon.png", "brand/icon-32.png",
        "brand/icon-192.png", "brand/icon-512.png", "brand/maskable.png"]) {
        copyFileSync(resolve(__dirname, "../public", file), resolve(output, file));
      }
    },
  }],
  build: { target: "es2020", outDir: resolve(__dirname, "../dist-menu"), emptyOutDir: true, sourcemap: false },
  server: { port: 8081, proxy: { "/api": process.env.VITE_DEV_API_PROXY || "http://127.0.0.1:8000" } },
});
