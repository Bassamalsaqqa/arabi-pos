import { defineConfig, loadEnv, normalizePath, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import path from "path";

// Vite removes license comments during minification. Ship the reader notices
// with its lazy chunk, without adding any files to the public web root.
const cameraNotices: Plugin = {
  name: "camera-reader-notices",
  renderChunk: {
    order: "post",
    handler(code, chunk) {
      if (!chunk.moduleIds.some(id => normalizePath(id).includes("/node_modules/@zxing/library/"))) return;
      const notices = ["@zxing/library", "ts-custom-error"].map(name =>
        name + "\n" + readFileSync(path.resolve(__dirname, "node_modules", name, "LICENSE"), "utf8"));
      return { code: code + "\n/*! " + notices.join("\n") + " */", map: null };
    },
  },
};

function remoteModules(): Plugin {
  const root = normalizePath(path.resolve(__dirname, "src")) + "/";
  return {
    name: "remote-modules",
    generateBundle(_, bundle) {
      const check = (id: string) => {
        const filename = normalizePath(id.split("?")[0]);
        const file = filename.startsWith(root) ? filename.slice(root.length) : filename.replace(/^src\//, "");
        if (file.startsWith("assets/products/") ||
          (file.startsWith("services/api/") && !/^services\/api\/(?:remote|[A-Za-z]+\.remote|platformRequest)\.ts$/.test(file))) {
          this.error("Remote application includes a demo dependency: " + file);
        }
      };
      for (const id of this.getModuleIds()) check(id);
      for (const entry of Object.values(bundle)) {
        const sources = entry.type === "chunk" ? Object.keys(entry.modules) : entry.originalFileNames;
        for (const source of sources) check(source);
      }
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, __dirname, "VITE_");
  const build = command === "build";
  const demo = env.VITE_APP_ENV === "demo" || env.VITE_APP_ENV === "test";
  if (build && ((env.VITE_APP_ENV === "production" && env.VITE_API_MODE !== "remote") ||
    (!demo && env.VITE_API_MODE === "mock"))) {
    throw new Error("Production builds must use VITE_API_MODE=remote");
  }
  const remote = build && env.VITE_API_MODE !== "mock";
  return {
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
    plugins: [remote && remoteModules(), cameraNotices],
    resolve: {
      alias: [
        ...(remote ? [{ find: /^@\/services\/api$/, replacement: path.resolve(__dirname, "src/services/api/remote.ts") }] : []),
        { find: "@", replacement: path.resolve(__dirname, "src") },
      ],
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
            return undefined;
          },
        },
      },
    },
  };
});
