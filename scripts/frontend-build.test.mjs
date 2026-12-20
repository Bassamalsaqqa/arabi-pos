import assert from "node:assert/strict";
import { test } from "node:test";
import { build, normalizePath } from "vite";

// Build a tiny consumer with the same resolver as the app. Check dependencies
// including lazy chunks without writing files or depending on minified strings.
async function graph(environment, mode, source = 'import { api } from "@/services/api"; globalThis.shop = api;') {
  const previous = { ...process.env };
  try {
    process.env.VITE_APP_ENV = environment;
    process.env.VITE_API_MODE = mode;
    const entry = "virtual:check-api";
    const result = await build({
      logLevel: "silent", publicDir: false, envFile: false,
      plugins: [{
        name: "api-test-entry",
        resolveId: id => id === entry ? "\0" + entry : null,
        load: id => id === "\0" + entry ? source : null,
      }],
      build: { write: false, minify: false, rollupOptions: { input: entry } },
    });
    return result.output.flatMap(item => item.type === "chunk" ? Object.keys(item.modules).map(normalizePath) : []);
  } finally {
    for (const key of ["VITE_APP_ENV", "VITE_API_MODE"]) {
      if (previous[key] == null) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("the remote build resolves the Laravel facade with no mock modules or demo products", async () => {
  const modules = await graph("production", "remote");
  assert.ok(modules.some(id => id.endsWith("/services/api/orders.remote.ts")));
  assert.deepEqual(modules.filter(id => /\/(?:api\/mockData\.ts|assets\/products\/)/.test(id)), []);
});

test("each explicit production build requires a remote API", async () => {
  for (const mode of ["mock", ""]) {
    await assert.rejects(graph("production", mode, "export const ready = true"), /VITE_API_MODE=remote/);
  }
});

test("production rejects accidental lazy imports of fixtures even outside the API facade", async () => {
  await assert.rejects(graph("production", "remote",
    'globalThis.demo = () => import("@/services/api/mockData");'), /mockData\.ts/);
});

test("sample products remain available in the explicit demo build", async () => {
  assert.ok((await graph("demo", "mock")).some(id => id.endsWith("/services/api/mockData.ts")));
});
