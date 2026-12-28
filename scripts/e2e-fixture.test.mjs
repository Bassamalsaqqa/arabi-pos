import assert from "node:assert/strict";
import {
  existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fixturePath, origins, serverDiagnostics, withFixture } from "./e2e-fixture.mjs";

function checkout(t) {
  const backend = mkdtempSync(join(tmpdir(), "e2e-test-"));
  t.after(() => rmSync(backend, { recursive: true, force: true }));
  mkdirSync(join(backend, "bootstrap/cache"), { recursive: true });
  return backend;
}

test("a clean checkout gets one Laravel key per run, only in PHP", async t => {
  const backend = checkout(t);
  await withFixture(backend, {}, async first => {
    const key = first.phpEnv().APP_KEY;
    assert.ok(/^base64:[A-Za-z0-9+/]{43}=$/.test(key));
    assert.ok(first.phpEnv().APP_KEY === key);
    assert.ok(!("APP_KEY" in first.clientEnv));
    assert.ok(!("APP_KEY" in first.playwrightEnv));
    const parent = Object.freeze({ APP_KEY: "inherited", APP_PREVIOUS_KEYS: "old", CI: "1" });
    await withFixture(backend, parent, async second => {
      assert.ok(second.phpEnv().APP_KEY !== key && second.phpEnv().APP_KEY !== parent.APP_KEY);
      assert.ok(!second.phpEnv().APP_PREVIOUS_KEYS);
      assert.ok(!("APP_KEY" in second.clientEnv || "APP_PREVIOUS_KEYS" in second.playwrightEnv));
      assert.equal(second.playwrightEnv.CI, "1");
      assert.notEqual(second.phpEnv().DB_DATABASE, first.phpEnv().DB_DATABASE);
    });
  });
  assert.ok(!existsSync(join(backend, ".env")));
});

test("PHP and Playwright share only this run's private database, even on failure", async t => {
  const backend = checkout(t);
  const parent = { DB_CONNECTION: "mysql", DB_URL: "mysql://example.invalid", DB_DATABASE: "live" };
  let database;
  await assert.rejects(withFixture(backend, parent, async run => {
    const php = run.phpEnv();
    database = fixturePath(run.playwrightEnv);
    assert.equal(php.APP_ENV, "testing");
    assert.equal(php.DB_CONNECTION, "sqlite");
    assert.equal(php.DB_URL, "");
    assert.equal(php.DB_DATABASE, database);
    assert.equal(dirname(dirname(database)), realpathSync(tmpdir()));
    assert.equal(php.APP_CONFIG_CACHE, join(dirname(database), "config.php"));
    assert.equal(lstatSync(database).size, 0);
    if (process.platform !== "win32") {
      assert.equal(lstatSync(database).mode & 0o777, 0o600);
      assert.equal(lstatSync(dirname(database)).mode & 0o777, 0o700);
    }
    assert.throws(() => fixturePath({}), /fixture/);
    assert.throws(() => fixturePath({ ...run.playwrightEnv, E2E_DIR: "../outside" }), /fixture/);
    writeFileSync(database, "seeded");
    assert.equal(fixturePath(run.playwrightEnv), database);
    writeFileSync(database + "-journal", "", { mode: 0o600 });
    throw new Error("simulated preparation failure");
  }), /simulated preparation failure/);
  assert.ok(!existsSync(dirname(database)));
});

test("cached configuration and cache overrides block preparation", async t => {
  const backend = checkout(t);
  const unexpected = () => assert.fail("must not run");
  await assert.rejects(withFixture(backend, { APP_CONFIG_CACHE: "elsewhere.php" }, unexpected), /config/);
  const cache = join(backend, "bootstrap/cache/config.php");
  writeFileSync(cache, "");
  await assert.rejects(withFixture(backend, {}, unexpected), /config/);
  if (process.platform !== "win32") {
    unlinkSync(cache);
    symlinkSync("missing", cache);
    await assert.rejects(withFixture(backend, {}, unexpected), /config/);
  }
});

test("revalidate before PHP and fixture writes, rejecting links and replacement files", async t => {
  await withFixture(checkout(t), {}, async run => {
    const database = run.phpEnv().DB_DATABASE;
    const other = join(dirname(database), "other");
    const denied = () => {
      assert.throws(() => fixturePath(run.playwrightEnv), /fixture/);
      assert.throws(() => run.phpEnv(), /fixture/);
    };
    linkSync(database, other);
    denied();
    unlinkSync(other);
    renameSync(database, other);
    try {
      if (process.platform !== "win32") {
        symlinkSync(other, database);
        denied();
        unlinkSync(database);
      }
      writeFileSync(database, "", { mode: 0o600 });
      denied();
    } finally {
      rmSync(database, { force: true });
      renameSync(other, database);
    }
    const cache = join(dirname(database), "config.php");
    writeFileSync(cache, "");
    assert.throws(() => run.phpEnv(), /config/);
    unlinkSync(cache);
  });
});

test("cleanup leaves unrelated files alone", async t => {
  let extra;
  await assert.rejects(withFixture(checkout(t), {}, async run => {
    const directory = dirname(run.phpEnv().DB_DATABASE);
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    extra = join(directory, "unrelated");
    writeFileSync(extra, "keep");
  }), { code: "ENOTEMPTY" });
  assert.ok(existsSync(extra));
});

test("isolated browser origins require three distinct bound ports and a private fixture", async t => {
  const ports = "45001,45002,45003";
  assert.throws(() => origins({ E2E_PORTS: ports }), /fixture/);
  await withFixture(checkout(t), { E2E_PORTS: "inherited" }, async ({ playwrightEnv }) => {
    assert.equal(playwrightEnv.E2E_PORTS, undefined);
    assert.deepEqual(origins({ ...playwrightEnv, E2E_PORTS: ports }), {
      api: "http://127.0.0.1:45001", pos: "http://127.0.0.1:45002", menu: "http://127.0.0.1:45003",
    });
    for (const value of ["45001,45001,45003", "1,2,3", "45001,45002,65536", "45001,45002,45003@external.invalid"])
      assert.throws(() => origins({ ...playwrightEnv, E2E_PORTS: value }), /ports/);
  });
});

test("server diagnostics discard raw logs and bound duplicate or malformed records", () => {
  const output = [];
  const report = serverDiagnostics(line => output.push(line));
  const frame = "backend/app/Support/CatalogPayload.php:47";
  const product = "E2E_EXCEPTION PATCH api/v1/products/{productId} Illuminate\\Database\\QueryException HY000/19 " + frame;
  const runtime = "E2E_RUNTIME memory_limit=-1 opcache=1 jit=0";
  for (const line of [runtime, runtime, product, product, "PHP Fatal error: secret", product + " secret",
    product.replace("HY000/19", "HY000/19 SELECT"), product.replace(frame, "/private/app.php:17"),
    product.replace("{productId}", "item?secret=1"), product.replace(frame, "x".repeat(500))]) report(line);
  assert.deepEqual(output, [runtime, product]);
  for (let i = 0; i < 100; i++) report("E2E_EXCEPTION POST api/v1/products Error - backend/app/Models/Product.php:" + i);
  assert.equal(output.length, 12);
});
