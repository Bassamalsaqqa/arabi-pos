import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { build, normalizePath } from "vite";

test("only the POS may request a same-origin camera under the existing script policy", () => {
  const merchant = readFileSync("deploy/hostinger-shared/public_html.htaccess", "utf8");
  const menu = readFileSync("deploy/hostinger-shared/menu.htaccess", "utf8");
  for (const headers of [merchant, readFileSync("public/.htaccess", "utf8")]) {
    assert.match(headers, /Permissions-Policy .*camera=\(self\)/);
    assert.match(headers, /Permissions-Policy .*microphone=\(\)/);
  }
  assert.match(menu, /Permissions-Policy .*camera=\(\)/);
  assert.match(merchant, /script-src 'self';/);
});

test("the production scanner bundles ZXing and its notices in a separate lazy chunk", async () => {
  const { output } = await build({
    logLevel: "silent", publicDir: false, envFile: false,
    build: {
      write: false,
      rollupOptions: { input: "src/components/camera/session.ts", preserveEntrySignatures: "strict" },
    },
  });
  const readers = output.filter(chunk => chunk.type === "chunk" &&
    chunk.moduleIds.some(id => normalizePath(id).includes("/node_modules/@zxing/library/")));
  assert.equal(readers.length, 1);
  assert.equal(readers[0].isDynamicEntry, true);
  assert.match(readers[0].code, /Apache License/);
  assert.match(readers[0].code, /Adrien Gibrat/);
});
