import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname),
  plugins: [react()],
  build: { outDir: resolve(__dirname, "../dist-menu"), emptyOutDir: true, sourcemap: false },
  server: { port: 8081, proxy: { "/api": "http://127.0.0.1:8000" } },
});
