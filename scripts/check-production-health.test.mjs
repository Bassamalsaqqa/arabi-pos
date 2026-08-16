import assert from "node:assert/strict";
import test from "node:test";
import {
  productionHealthConfig,
  runProductionHealthChecks,
} from "./check-production-health.mjs";

const env = {
  POS_BASE_URL: "https://pos.example",
  MENU_BASE_URL: "https://menu.example",
  MENU_SMOKE_SLUG: "demo-store",
};

function responseFor(url) {
  if (url.endsWith("/api/v1/health")) {
    return Response.json({ data: { status: "ok", database: "ok", version: 1 } });
  }
  if (url.endsWith("/api/monitoring-not-found")) {
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  }
  if (url.includes("/api/v1/public/menu/")) {
    return Response.json({ data: { slug: "demo-store", store: { name: "Demo" }, categories: [{}] } });
  }
  return new Response('<div id="root"></div>', { headers: { "Content-Type": "text/html" } });
}

test("production monitor validates every expected surface and retries once", async () => {
  let healthAttempts = 0;
  const results = await runProductionHealthChecks({
    env,
    retryDelayMs: 0,
    fetchImpl: async (url) => {
      if (url.endsWith("/api/v1/health") && healthAttempts++ === 0) {
        throw new Error("temporary network failure");
      }
      return responseFor(url);
    },
  });

  assert.equal(results.length, 6);
  assert.equal(results.find((result) => result.name === "API and database health")?.attempts, 2);
  assert.ok(results.every((result) => result.status === 200 || result.status === 404));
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
