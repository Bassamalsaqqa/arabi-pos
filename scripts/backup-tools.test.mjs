import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const bash = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";

function bashPath(value) {
  if (process.platform !== "win32") return value;
  const converted = spawnSync(bash, ["-lc", 'cygpath -u "$1"', "bash", value], { encoding: "utf8" });
  assert.equal(converted.status, 0, converted.stderr);
  return converted.stdout.trim();
}

const backupScript = bashPath(resolve("deploy/hostinger-shared/backup-encrypted.sh"));
const verifyScript = bashPath(resolve("deploy/hostinger-shared/verify-encrypted-backup.sh"));

function run(script, args = [], env = {}) {
  return spawnSync(bash, [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

test("shared-host backup creates and verifies an encrypted local fixture", () => {
  const root = mkdtempSync(resolve(".test-backup-"));
  try {
    const app = join(root, "backend");
    const storage = join(app, "storage", "app");
    const bin = join(root, "bin");
    const backups = join(root, "backups");
    mkdirSync(storage, { recursive: true });
    mkdirSync(bin);
    writeFileSync(join(app, ".env"), "APP_ENV=testing\n");
    writeFileSync(join(app, "REVISION"), "0123456789abcdef0123456789abcdef01234567\n");
    writeFileSync(join(storage, "upload.txt"), "private fixture\n");
    const key = join(root, "backup.key");
    writeFileSync(key, "correct horse battery staple with 40 bytes\n");
    chmodSync(key, 0o600);

    const dump = join(bin, "fake-mysqldump");
    writeFileSync(dump, "#!/usr/bin/env bash\nprintf '%s\\n' '-- SQL fixture' 'CREATE TABLE example (id INT);'\n");
    chmodSync(dump, 0o700);
    const config = join(root, "backup.env");
    writeFileSync(config, [
      "DB_HOST='localhost'",
      "DB_PORT='3306'",
      "DB_DATABASE='fixture'",
      "DB_USERNAME='fixture'",
      "DB_PASSWORD='fixture'",
      `APP_ROOT='${bashPath(app)}'`,
      `LOCAL_BACKUP_DIR='${bashPath(backups)}'`,
      `BACKUP_ENCRYPTION_KEY_FILE='${process.platform === "win32" ? key.replaceAll("\\", "/") : key}'`,
      "BACKUP_ALLOW_LOCAL_ONLY='true'",
      "BACKUP_RETENTION_DAYS='14'",
      "",
    ].join("\n"));
    chmodSync(config, 0o600);

    const created = run(backupScript, [], {
      ARABI_POS_BACKUP_ENV: bashPath(config),
      MYSQLDUMP_BIN: bashPath(dump),
    });
    assert.equal(created.status, 0, created.stderr);
    const artifact = created.stdout.trim().split(/\r?\n/).at(-1);
    assert.ok(artifact?.endsWith(".tar.gz.enc"));
    const artifactFile = readdirSync(backups).find((name) => name.endsWith(".tar.gz.enc"));
    assert.ok(artifactFile);
    assert.notEqual(readFileSync(join(backups, artifactFile), "utf8").includes("CREATE TABLE"), true);

    const verified = run(verifyScript, [artifact, process.platform === "win32" ? key.replaceAll("\\", "/") : key]);
    assert.equal(verified.status, 0, verified.stderr);
    assert.match(verified.stdout, /integrity and decryption verified/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("shared-host backup fails closed without an off-site destination", () => {
  const result = run(backupScript, [], { ARABI_POS_BACKUP_ENV: "/missing/backup.env" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Cannot read backup configuration/);
});
