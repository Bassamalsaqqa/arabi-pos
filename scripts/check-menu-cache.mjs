// Run against a staged menu origin and published fixtures, without cache busters.
// node scripts/check-menu-cache.mjs http://127.0.0.1:8080 olive lemon
import assert from "node:assert/strict";

const [origin, ...slugs] = process.argv.slice(2);
assert.ok(origin && slugs.length, "Supply the menu origin and at least one published fixture slug.");
const browser = "Mozilla/5.0";
const crawler = "facebookexternalhit/1.1";

async function get(path, agent = browser) {
  const response = await fetch(new URL(path, origin), {
    headers: { "User-Agent": agent }, redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, 200, `${path} ${agent} returned ${response.status}`);
  return response;
}

const shell = await (await get("/index.html")).text();
const [before, after] = shell.split("<!-- SOCIAL_META -->");
assert.ok(before && after, "Static shell is missing the social metadata placeholder");
for (const slug of slugs) {
  assert.match(slug, /^[a-z0-9-]{3,60}$/);
  const { data } = await (await get("/api/v1/public/menu/" + slug)).json();
  assert.equal(data.slug, slug);
  const title = (data.store.nameAr ?? data.store.name)
    .replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("'", "&#039;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  // Start with opposite variants on two cache keys. Repeat the first request
  // on each to catch either response replacing the other in a shared cache.
  for (const [path, agents] of [
    [`/${slug}`, [crawler, browser, crawler]],
    [`/${slug}/`, [browser, crawler, browser]],
  ]) {
    for (const agent of agents) {
      const response = await get(path, agent);
      const html = await response.text();
      const label = `${path} ${agent}`;
      const tokens = name => response.headers.get(name)?.toLowerCase().split(",").map(value => value.trim()) ?? [];
      const cache = tokens("cache-control");
      assert.ok(tokens("vary").includes("user-agent"), `${label} missing Vary: User-Agent`);
      assert.ok(cache.includes("private") && !cache.includes("public"), `${label} allows shared caching`);
      if (agent === crawler) {
        assert.ok(cache.includes("no-store"), `${label} missing no-store`);
        assert.ok(html.startsWith(before) && html.endsWith(after), `${label} changed the application shell`);
        assert.ok(html.includes(`property="og:title" content="${title}"`), `${label} wrong preview title`);
        assert.ok(html.includes(`rel="canonical" href="https://menu.palsync.net/${slug}"`), `${label} wrong canonical URL`);
      } else {
        assert.ok(cache.includes("no-cache"), `${label} missing revalidation`);
        assert.ok(html === shell, `${label} differed from the static shell`);
      }
    }
  }
}
console.log(`Menu cache checks passed for ${slugs.length} fixture(s) in both request orders.`);
