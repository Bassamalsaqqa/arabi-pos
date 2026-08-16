import { defineConfig } from "vite";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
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
  plugins: [mode === "development" && componentTagger()].filter(Boolean),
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
}));
