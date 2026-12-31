import { fileURLToPath } from "node:url";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_DELAY_MS = 2_000;

function cleanBaseUrl(value, fallback) {
  return (value || fallback).replace(/\/+$/, "");
}

export function productionHealthConfig(env = process.env) {
  const posBaseUrl = cleanBaseUrl(env.POS_BASE_URL, "https://pos.palsync.net");
  const menuBaseUrl = cleanBaseUrl(env.MENU_BASE_URL, "https://menu.palsync.net");
  const menuSlug = env.MENU_SMOKE_SLUG || "test-store";

  if (!/^[a-z0-9-]{3,60}$/.test(menuSlug)) {
    throw new Error("MENU_SMOKE_SLUG must be a URL-safe published menu slug.");
  }

  const menuMode = env.MENU_SMOKE_MODE || "merchant";
  assert(["showcase", "merchant", "legacy"].includes(menuMode), "Invalid expected menu mode.");
  return { posBaseUrl, menuBaseUrl, menuSlug, menuMode };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function parseJson(body, label) {
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${label} did not return valid JSON.`);
  }
}

function assertHtml(body, label) {
  assert(/<div\s+id=["']root["']>\s*<\/div>/i.test(body), `${label} did not return the React application shell.`);
}

function assertSecurityHeaders(headers, label) {
  const csp = headers.get("content-security-policy") || "";
  const hsts = headers.get("strict-transport-security") || "";
  assert(csp.includes("default-src 'self'"), `${label} is missing the default CSP boundary.`);
  assert(csp.includes("script-src 'self'"), `${label} does not restrict scripts to self.`);
  assert(csp.includes("object-src 'none'"), `${label} does not disable plugins.`);
  assert(csp.includes("frame-ancestors 'none'"), `${label} does not block framing.`);
  assert(!csp.includes("'unsafe-eval'"), `${label} CSP permits unsafe-eval.`);
  assert(!/script-src[^;]*'unsafe-inline'/.test(csp), `${label} CSP permits inline scripts.`);
  assert(/^max-age=\d+/.test(hsts), `${label} is missing HSTS.`);
  assert(headers.get("x-content-type-options")?.toLowerCase() === "nosniff", `${label} is missing nosniff.`);
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function publishedMenu(body, slug) {
  const data = parseJson(body, "Published menu API")?.data;
  assert(data?.slug === slug, "Published menu returned the wrong slug.");
  assert(hasText(data.store?.name), "Published menu store identity is missing.");
  assert(Array.isArray(data.categories), "Published menu categories are missing.");
  assert(data.categories.length > 0, "Published acceptance menu has no visible categories.");
  return data;
}

export function productionChecks(config) {
  const { posBaseUrl, menuBaseUrl, menuSlug } = config;
  const menuUrl = `${menuBaseUrl}/api/v1/public/menu/${menuSlug}`;

  return [
    {
      name: "API and database health",
      url: `${posBaseUrl}/api/v1/health`,
      status: 200,
      contentType: "application/json",
      validate(body) {
        const payload = parseJson(body, "Health endpoint");
        assert(payload?.data?.status === "ok", "API health status is not ok.");
        assert(payload?.data?.database === "ok", "Database health status is not ok.");
        assert(payload?.data?.version === 1, "Unexpected API contract version.");
      },
    },
    {
      name: "POS application shell",
      url: `${posBaseUrl}/`,
      status: 200,
      contentType: "text/html",
      validate: (body) => assertHtml(body, "POS root"),
    },
    {
      name: "POS deep-link routing",
      url: `${posBaseUrl}/products`,
      status: 200,
      contentType: "text/html",
      validate: (body) => assertHtml(body, "POS deep link"),
    },
    {
      name: "JSON API not-found contract",
      url: `${posBaseUrl}/api/monitoring-not-found`,
      status: 404,
      contentType: "application/json",
      validate(body) {
        const payload = parseJson(body, "Unknown API route");
        assert(payload?.error?.code === "not_found", "Unknown API route did not return the not_found contract.");
      },
    },
    {
      name: "Published menu application shell",
      url: `${menuBaseUrl}/${menuSlug}`,
      status: 200,
      contentType: "text/html",
      validate: (body) => assertHtml(body, "Published menu route"),
    },
    {
      name: "Published menu API contract",
      url: `${menuUrl}?contract=2026-08`,
      status: 200,
      contentType: "application/json",
      validate: (body) => publishedMenu(body, menuSlug),
    },
    {
      name: "Browser menu API contract",
      url: menuUrl,
      status: 200,
      contentType: "application/json",
      validate(body) {
        // Keep in sync with menu/src/menuApi.ts and the fields App.tsx reads on render.
        const data = publishedMenu(body, menuSlug);
        assert(hasText(data.store.currency), "Menu currency is missing.");
        assert(hasText(data.store.theme?.primary), "Menu theme is missing.");
        assert(Array.isArray(data.serviceModes) && data.serviceModes.length > 0
          && data.serviceModes.every(hasText), "Menu service modes are missing or invalid.");
        const simulation = config.menuMode === "showcase";
        assert(data.simulation === (config.menuMode === "legacy" ? undefined : simulation), "Unexpected menu simulation mode.");
        if (simulation) {
          assert(data.whatsappNumber === null && !data.store.phone && !data.store.address && !data.store.logoUrl
            && !data.orderingNote && !data.orderingNoteAr, "Practice menu exposes a contact.");
          assert(data.menuNote === "Practice menu · No request will be sent"
            && data.menuNoteAr === "قائمة تجريبية · لن يُرسل طلب", "Practice warning missing.");
        } else {
          assert(hasText(data.whatsappNumber), "Menu WhatsApp number is missing.");
        }
        assert(typeof data.availability?.isOpen === "boolean", "Menu availability is invalid.");
        assert(data.categories.every((category) => Array.isArray(category?.products)), "Menu products array is missing.");
        assert(data.categories.some(category => category.products.some(item => hasText(item?.key) && Number.isFinite(item.price))),
          "Published acceptance menu has no visible priced product.");
      },
    },
  ];
}

export async function runProductionHealthChecks({
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
} = {}) {
  const checks = productionChecks(productionHealthConfig(env));

  return Promise.all(checks.map(async (check) => {
    let firstError;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const startedAt = performance.now();

      try {
        const response = await fetchImpl(check.url, {
          cache: "no-store",
          headers: {
            Accept: `${check.contentType}, */*;q=0.1`,
            "User-Agent": "Arabi-POS-Production-Monitor/1.0",
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        const body = await response.text();
        const contentType = response.headers.get("content-type") || "";

        assert(response.status === check.status, `${check.name} returned HTTP ${response.status}; expected ${check.status}.`);
        assert(contentType.toLowerCase().includes(check.contentType), `${check.name} returned unexpected content type ${contentType || "(missing)"}.`);
        assertSecurityHeaders(response.headers, check.name);
        check.validate(body);

        return {
          name: check.name,
          status: response.status,
          durationMs: Math.round(performance.now() - startedAt),
          attempts: attempt,
        };
      } catch (error) {
        firstError ??= error;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }

    const message = firstError instanceof Error ? firstError.message : String(firstError);
    throw new Error(`${check.name} failed twice: ${message}`);
  }));
}

async function main() {
  const results = await runProductionHealthChecks();
  for (const result of results) {
    console.log(`PASS ${result.name} (${result.status}, ${result.durationMs} ms, ${result.attempts} attempt${result.attempts === 1 ? "" : "s"})`);
  }
  console.log(`Production health checks passed: ${results.length}/${results.length}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(`Production health check failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
