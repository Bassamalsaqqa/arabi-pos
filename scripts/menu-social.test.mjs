import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const socialPhp = resolve(import.meta.dirname, "../deploy/hostinger-shared/menu-social.php");

function runSocialWithFixture(fixture, slug = "cafe-one") {
  const dir = mkdtempSync(join(tmpdir(), "menu-social-test-"));
  try {
    const shell = '<!doctype html><html><head><title>Fallback</title><!-- SOCIAL_META --></head><body>ok</body></html>';
    writeFileSync(join(dir, "index.html"), shell);

    // Replace remote API fetch with local fixture data via PHP wrapper so no network access is used.
    const source = readFileSync(socialPhp, "utf8")
      .replace("function fetch_menu(string $slug): ?array", "function unused_fetch_menu(string $slug): ?array");
    const injected = source.replace(
      "$menu = $slug !== '' ? fetch_menu($slug) : null;",
      `$menu = json_decode(${JSON.stringify(JSON.stringify(fixture))}, true);`,
    );
    const runner = join(dir, "social.php");
    writeFileSync(runner, injected);
    const wrapper = `<?php
      $_GET['slug'] = ${JSON.stringify(slug)};
      ob_start();
      require ${JSON.stringify(runner)};
      $body = ob_get_clean();
      echo json_encode(['headers' => headers_list(), 'body' => $body]);
    `;
    const wrapperPath = join(dir, "run.php");
    writeFileSync(wrapperPath, wrapper);
    const output = execFileSync("php", ["-f", wrapperPath], { encoding: "utf8" });
    return JSON.parse(output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("menu-social uses merchant-first metadata, safe escaping, and blank-string fallbacks", () => {
  const { body } = runSocialWithFixture({
    defaultLocale: "en",
    menuNoteAr: "   ",
    menuNote: 'Fresh "coffee" & <tea>',
    store: {
      nameAr: "",
      name: 'Saha <Cafe> & "Bakery"',
      logoUrl: "https://cdn.example.com/logo.png?size=512&v=1",
    },
  }, "saha-cafe");

  assert.ok(body.startsWith('<!doctype html><html><head><title>Fallback</title>'));
  assert.ok(body.endsWith("</head><body>ok</body></html>"));
  assert.ok(body.includes('rel="canonical" href="https://menu.palsync.net/saha-cafe"'));
  assert.ok(body.includes('property="og:title" content="Saha &lt;Cafe&gt; &amp; &quot;Bakery&quot;"'));
  assert.ok(body.includes('property="og:site_name" content="Saha &lt;Cafe&gt; &amp; &quot;Bakery&quot;"'));
  assert.ok(!body.includes('content="Arabi POS"'));
  assert.ok(body.includes('property="og:description" content="Fresh &quot;coffee&quot; &amp; &lt;tea&gt;"'));
  assert.ok(body.includes('property="og:locale" content="en_US"'));
  assert.ok(body.includes('property="og:locale:alternate" content="ar_PS"'));
  assert.ok(body.includes('property="og:image" content="https://cdn.example.com/logo.png?size=512&amp;v=1"'));
  assert.ok(body.includes('name="twitter:card" content="summary"'));
  assert.ok(!body.includes('property="og:image:width"'));
});

test("menu-social rejects unsafe logo URLs and falls back to default preview image", () => {
  for (const unsafe of [
    "javascript:alert(1)",
    "http://cdn.example.com/logo.png",
    "https://user:pass@cdn.example.com/logo.png",
    "https://cdn.example.com/bad url.png",
  ]) {
    const { body } = runSocialWithFixture({
      defaultLocale: "ar",
      menuNoteAr: "قهوة طازجة",
      store: { nameAr: "مقهى", logoUrl: unsafe },
    }, "demo-cafe");
    assert.ok(body.includes('property="og:image" content="https://menu.palsync.net/social-preview.jpg"'));
    assert.ok(body.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(body.includes('property="og:image:width" content="1200"'));
    assert.ok(body.includes('property="og:locale" content="ar_PS"'));
  }
});

test("showcase shares preview warnings in the default language", () => {
  const preview = { simulation: true, store: { nameAr: "فرع المنارة", name: "Al-Manara Branch" },
    menuNoteAr: "قائمة تجريبية · لن يُرسل طلب", menuNote: "Practice menu · No request will be sent" };
  for (const defaultLocale of ["ar", "en"]) {
    const { body } = runSocialWithFixture({ ...preview, defaultLocale });
    const notice = defaultLocale === "ar" ? preview.menuNoteAr : preview.menuNote;
    assert.ok(body.includes(`property="og:description" content="${notice}"`));
    assert.ok(body.includes(`name="twitter:description" content="${notice}"`));
    assert.doesNotMatch(body, /WhatsApp/);
  }
});
