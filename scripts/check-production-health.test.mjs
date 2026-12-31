import assert from "node:assert/strict";
import test from "node:test";
import {
  productionChecks,
  productionHealthConfig,
  runProductionHealthChecks,
} from "./check-production-health.mjs";

const env = {
  POS_BASE_URL: "https://pos.example",
  MENU_BASE_URL: "https://menu.example",
  MENU_SMOKE_SLUG: "demo-store",
};

const menuUrl = "https://menu.example/api/v1/public/menu/demo-store";
const legacyUrl = menuUrl + "?contract=2026-08";
const published = { slug: "demo-store", store: { name: "Demo" }, categories: [{ key: "food", name: "Food", products: [{ key: "apple", price: 1 }] }] };
const current = {
  ...published, simulation: false,
  store: { ...published.store, currency: "ILS", theme: { primary: "#166534" } },
  serviceModes: ["pickup"],
  whatsappNumber: "12025550123",
  availability: { isOpen: false },
};

function responseFor(url, headerOverrides = {}) {
  const headers = {
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'",
    "Strict-Transport-Security": "max-age=31536000",
    "X-Content-Type-Options": "nosniff",
    ...headerOverrides,
  };
  if (url.endsWith("/api/v1/health")) {
    return Response.json({ data: { status: "ok", database: "ok", version: 1 } }, { headers });
  }
  if (url.endsWith("/api/monitoring-not-found")) {
    return Response.json({ error: { code: "not_found" } }, { status: 404, headers });
  }
  if (url === legacyUrl) return Response.json({ data: published }, { headers });
  if (url === menuUrl) return Response.json({ data: current }, { headers });
  return new Response('<div id="root"></div>', { headers: { ...headers, "Content-Type": "text/html" } });
}

test("production monitor validates every expected surface and retries once", async () => {
  const requests = [];
  let healthAttempts = 0;
  const results = await runProductionHealthChecks({
    env,
    retryDelayMs: 0,
    fetchImpl: async (url, options) => {
      requests.push([url, options.method ?? "GET"]);
      if (url.endsWith("/api/v1/health") && healthAttempts++ === 0) {
        throw new Error("temporary network failure");
      }
      return responseFor(url);
    },
  });

  assert.equal(results.length, 7);
  assert.ok(requests.every(([, method]) => method === "GET"));
  assert.deepEqual(requests.map(([url]) => url).sort(), [
    "https://pos.example/api/v1/health",
    "https://pos.example/api/v1/health", // one retry
    "https://pos.example/",
    "https://pos.example/products",
    "https://pos.example/api/monitoring-not-found",
    "https://menu.example/demo-store",
    menuUrl,
    legacyUrl,
  ].sort());
  assert.equal(results.find((result) => result.name === "API and database health")?.attempts, 2);
  assert.ok(results.every((result) => result.status === 200 || result.status === 404));
});

const menuShell = productionChecks(productionHealthConfig(env))
  .find((check) => check.url === "https://menu.example/demo-store");

test("production monitor accepts whitespace inside the built menu's empty React root", () => {
  menuShell.validate('<div id="root">\n</div>');
  menuShell.validate('<div id="root">\r\n  \t</div>');
});

test("production monitor rejects menu shells with content or the wrong root", () => {
  for (const html of [
    '<div id="root">\nUnavailable\n</div>',
    '<div id="root"><span></span></div>',
    '<div id="app">\n</div>',
  ]) {
    assert.throws(() => menuShell.validate(html), /did not return the React application shell/);
  }
});

test("production monitor rejects invalid published slugs", () => {
  assert.throws(
    () => productionHealthConfig({ ...env, MENU_SMOKE_SLUG: "Not Valid" }),
    /URL-safe published menu slug/,
  );
});

test("production monitor fails closed after two invalid responses", async () => {
  await assert.rejects(
    runProductionHealthChecks({
      env,
      retryDelayMs: 0,
      fetchImpl: async () => new Response("wrong", { status: 200, headers: { "Content-Type": "text/plain" } }),
    }),
    /failed twice/,
  );
});

test("production monitor rejects missing or weakened security headers", async () => {
  await assert.rejects(
    runProductionHealthChecks({
      env,
      retryDelayMs: 0,
      fetchImpl: async (url) => responseFor(url, {
        "Content-Security-Policy": "default-src *; script-src 'self' 'unsafe-inline'",
        "Strict-Transport-Security": "",
      }),
    }),
    /failed twice: .*CSP/,
  );
});

async function assertMenuFailure(target, body, expected, status = 200) {
  let attempts = 0;
  await assert.rejects(
    runProductionHealthChecks({
      env,
      retryDelayMs: 0,
      fetchImpl: async (url) => {
        const response = responseFor(url);
        if (url !== target) return response;
        attempts++;
        return Response.json(body, { status, headers: response.headers });
      },
    }),
    expected,
  );
  assert.equal(attempts, 2);
}

for (const [field, patch] of [
  ["slug", { slug: "another-store" }],
  ["currency", { store: { ...current.store, currency: "" } }],
  ["theme", { store: { ...current.store, theme: null } }],
  ["categories", { categories: null }],
  ["empty catalog", { categories: [] }],
  ["missing price", { categories: [{ key: "food", products: [{ key: "apple" }] }] }],
  ["products", { categories: [{ key: "food", name: "Food" }] }],
  ["serviceModes", { serviceModes: [] }],
  ["serviceModes type", { serviceModes: "pickup" }],
  ["whatsappNumber", { whatsappNumber: null }],
  ["availability", { availability: { isOpen: "false" } }],
]) {
  test(`browser menu rejects invalid ${field} even when the legacy URL passes`, async () => {
    await assertMenuFailure(menuUrl, { data: { ...current, ...patch } }, /Browser menu API contract failed twice/);
  });
}

test("a healthy browser response cannot hide a broken legacy URL", async () => {
  await assertMenuFailure(legacyUrl, { data: { ...published, store: {} } }, /Published menu API contract failed twice: .*store identity/);
});

test("an unpublished menu fails the browser check even if the legacy URL still responds", async () => {
  await assertMenuFailure(menuUrl, { error: { code: "not_found" } }, /Browser menu API contract failed twice: .*HTTP 404/, 404);
});

test("the showcase monitor requires both warnings and no handoff", () => {
  const check = productionChecks(productionHealthConfig({ ...env, MENU_SMOKE_MODE: "showcase" })).at(-1);
  const preview = { ...current, simulation: true, whatsappNumber: null,
    menuNote: "Practice menu · No request will be sent", menuNoteAr: "قائمة تجريبية · لن يُرسل طلب" };
  const validate = data => check.validate(JSON.stringify({ data }));
  validate(preview);
  assert.throws(() => validate(current), /simulation/);
  assert.throws(() => validate({ ...preview, orderingNote: "Call us" }), /contact/);
  const legacy = productionChecks(productionHealthConfig({ ...env, MENU_SMOKE_MODE: "legacy" })).at(-1);
  legacy.validate(JSON.stringify({ data: { ...current, simulation: undefined } }));
  assert.throws(() => legacy.validate(JSON.stringify({ data: preview })), /simulation/);
  assert.throws(() => validate({ ...preview, whatsappNumber: current.whatsappNumber }), /contact/);
  assert.throws(() => validate({ ...preview, menuNoteAr: "" }), /warning/);
});
