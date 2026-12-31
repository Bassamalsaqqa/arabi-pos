import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkWebFiles, copyBackend, withReleaseSource } from "./release-source.mjs";

function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), "pos-package-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const write = (path, text = "fixture") => {
    const file = join(root, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  };
  try {
    git("init", "--quiet");
    write(".gitignore", "*.local\nnode_modules/\n.build/\n");
    write("node_modules/tool.local");
    write("backend/app/Console/Command.php");
    write("backend/commerce.sql");
    write("backend/database/data.sqlite-wal");
    write("backend/storage/app/private/upload.pdf");
    write("backend/storage/framework/down");
    write("backend/bootstrap/cache/config.php");
    write("backend/tests/Feature/Test.php");
    write("backend/.env");
    write("backend/database/migrations/stores.php");
    write("backend/composer.lock");
    write("public/index.html");
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "Source");
    write("public/secret.local");
    run({ root, git, write });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

test("release source is pinned to Git and private runtime files stay out of both roots", () => fixture(({ root, git }) => {
  let snapshot;
  withReleaseSource(root, (source, revision) => {
    snapshot = source;
    assert.equal(revision, git("rev-parse", "HEAD"));
    assert.deepEqual(readdirSync(join(source, "public")), ["index.html"]);
    const out = join(root, ".build", "backend");
    copyBackend(source, out, revision);
    assert.equal(readFileSync(join(out, "REVISION"), "utf8").trim(), revision);
    assert.ok(existsSync(join(out, "database/migrations/stores.php")));
    assert.ok(existsSync(join(out, "app/Console/Command.php")));
    for (const path of [".env", "database/data.sqlite-wal", "commerce.sql", "tests", "storage/framework/down"]) {
      assert.equal(existsSync(join(out, path)), false);
    }
    assert.deepEqual(readdirSync(join(out, "storage/app/private")), []);
    assert.deepEqual(readdirSync(join(out, "bootstrap/cache")), []);
  });
  assert.ok(!existsSync(snapshot));
}));

test("release rejects uncommitted application edits and unexpected web files", () => fixture(({ root, write }) => {
  write("backend/app/Console/Command.php", "unreviewed");
  assert.throws(() => withReleaseSource(root, () => assert.fail("Built a dirty source")), /clean/);
  for (const menu of [false, true]) {
    const dir = menu ? "dist-menu" : "dist";
    write(dir + "/assets/application.js");
    checkWebFiles(join(root, dir), menu);
    write(dir + "/assets/private.dump");
    assert.throws(() => checkWebFiles(join(root, dir), menu), /Unexpected/);
  }
}));

test("only the exact Lucide license is allowed in the menu root", () => fixture(({ root, write }) => {
  const dir = join(root, "dist-menu");
  write("dist-menu/lucide-LICENSE.txt");
  checkWebFiles(dir, true);
  assert.throws(() => checkWebFiles(dir, false), /Unexpected/);
  write("dist-menu/other-LICENSE.txt");
  assert.throws(() => checkWebFiles(dir, true), /Unexpected/);
}));
