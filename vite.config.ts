import { defineConfig } from "vite";
import path from "path";
import { readFileSync } from "node:fs";

// https://vitejs.dev/config/
export default defineConfig({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
    proxy: {
      "/api": process.env.VITE_DEV_API_PROXY || "http://127.0.0.1:8000",
    },
  },
  plugins: [{
    name: "alexandria-license",
    generateBundle() {
      this.emitFile({
        type: "asset", fileName: "alexandria-OFL.txt",
        source: readFileSync(path.resolve(__dirname, "node_modules/@fontsource-variable/alexandria/LICENSE")),
      });
    },
  }],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
  },
  build: {
    target: "es2020",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules[\\/](@?react|react-dom|react-router)/.test(id)) return "react-vendor";
          if (id.includes("@tanstack")) return "query-vendor";
          if (/node_modules[\\/](@radix-ui|lucide-react|sonner)/.test(id)) return "ui-vendor";
          if (/node_modules[\\/](react-hook-form|@hookform|zod)/.test(id)) return "forms-vendor";
          if (id.includes("recharts")) return "charts-vendor";
          return undefined;
        },
      },
    },
  },
});
