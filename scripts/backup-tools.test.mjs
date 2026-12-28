import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

function nativeToolPath(value) {
  return process.platform === "win32" ? value.replaceAll("\\", "/") : value;
}

const backupScript = bashPath(resolve("deploy/hostinger-shared/backup-encrypted.sh"));
const verifyScript = bashPath(resolve("deploy/hostinger-shared/verify-encrypted-backup.sh"));
const restoreScript = bashPath(resolve("deploy/hostinger-shared/restore-encrypted-backup.sh"));

function run(script, args = [], env = {}) {
  return spawnSync(bash, [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

const sampleSql = [
  "/*M!999999\\- enable the sandbox mode */ ",
  ...["migrations", "stores", "orders", "payments", "cash_drawer_events", "products", "users"].map(table => "CREATE TABLE `" + table + "` (id INT);"),
].map(line => "'" + line + "'").join(" ");

test("conditional payload validation propagates a checksum failure", () => {
  const root = mkdtempSync(resolve(".test-backup-"));
  try {
    const checks = bashPath(resolve("deploy/hostinger-shared/backup-checks.sh"));
    const result = run("-c", [`
      set -euo pipefail
      source "$1"
      cd "$2" || exit 1
      mkdir -p storage/app
      touch .env backup-info.txt
      printf '%s\\n' ${sampleSql} | gzip > database.sql.gz
      tar -czf runtime.tar.gz .env storage/app
      sha256sum database.sql.gz runtime.tar.gz > payload.sha256
      tar -czf payload.tar.gz database.sql.gz runtime.tar.gz payload.sha256 backup-info.txt

      pos_check_payload "$2" >/dev/null
      sha256sum() { echo "simulated checksum failure" >&2; return 1; }
      if pos_check_payload "$2"; then
        exit 1
      fi
      echo "payload rejected"
    `, "bash", checks, bashPath(root)]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /simulated checksum failure/);
    assert.match(result.stdout, /payload rejected/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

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
    writeFileSync(dump, "#!/usr/bin/env bash\nprintf '%s\\n' " + sampleSql + "\n");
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

    if (process.platform !== "win32" && spawnSync("php", ["-v"]).status === 0) {
      const inventory = () => spawnSync("php", ["-n", "deploy/hostinger-shared/storage-report.php", storage, backups], { encoding: "utf8" });
      const before = readdirSync(backups);
      const measured = inventory();
      assert.equal(measured.status, 0, measured.stderr);
      const report = JSON.parse(measured.stdout);
      assert.equal(report.storage_app_files, 1);
      assert.equal(report.storage_app_bytes, Buffer.byteLength("private fixture\n"));
      assert.equal(report.private_pairs, 1);
      assert.equal(report.archive_files, 1);
      assert.equal(report.archive_bytes, readFileSync(join(backups, artifactFile)).byteLength);
      assert.match(report.latest_pair_utc, /^\d{8}T\d{6}Z$/);
      assert.ok(!measured.stdout.includes("upload.txt") && !measured.stdout.includes(root));
      assert.deepEqual(readdirSync(backups), before);
      chmodSync(backups, 0o755);
      assert.notEqual(inventory().status, 0);
      chmodSync(backups, 0o700);
    }

    for (const content of ["", "CREATE TABLE orders (id INT);"]) {
      writeFileSync(dump, "#!/usr/bin/env bash\nprintf '%s\\n' '" + content + "'\n");
      const missing = run(backupScript, [], { ARABI_POS_BACKUP_ENV: bashPath(config), MYSQLDUMP_BIN: bashPath(dump) });
      assert.notEqual(missing.status, 0, "Empty or partial SQL must never produce a successful backup");
      assert.match(missing.stderr, /Missing table/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("shared-host backup fails closed without an off-site destination", () => {
  const result = run(backupScript, [], { ARABI_POS_BACKUP_ENV: "/missing/backup.env" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Cannot read backup configuration/);
});

test("encrypted backup completes a guarded isolated restore drill", () => {
  const root = mkdtempSync(resolve(".test-restore-"));
  try {
    const app = join(root, "production-backend");
    const storage = join(app, "storage", "app");
    const bin = join(root, "bin");
    const backups = join(root, "backups");
    const restoreRoot = join(root, "isolated-restore");
    mkdirSync(storage, { recursive: true });
    mkdirSync(bin);
    writeFileSync(join(app, ".env"), "APP_ENV=production\nDB_DATABASE=production\n");
    writeFileSync(join(app, "REVISION"), "0123456789abcdef0123456789abcdef01234567\n");
    writeFileSync(join(storage, "upload.txt"), "private fixture\n");
    const key = join(root, "backup.key");
    writeFileSync(key, "correct horse battery staple with 40 bytes\n");
    chmodSync(key, 0o600);

    const dump = join(bin, "fake-mysqldump");
    writeFileSync(dump, "#!/usr/bin/env bash\nprintf '%s\\n' " + sampleSql + "\n");
    chmodSync(dump, 0o700);
    const backupConfig = join(root, "backup.env");
    writeFileSync(backupConfig, [
      "DB_HOST='localhost'", "DB_PORT='3306'", "DB_DATABASE='production'",
      "DB_USERNAME='fixture'", "DB_PASSWORD='fixture'",
      `APP_ROOT='${bashPath(app)}'`, `LOCAL_BACKUP_DIR='${bashPath(backups)}'`,
      `BACKUP_ENCRYPTION_KEY_FILE='${nativeToolPath(key)}'`, "BACKUP_ALLOW_LOCAL_ONLY='true'", "",
    ].join("\n"));
    chmodSync(backupConfig, 0o600);
    const created = run(backupScript, [], {
      ARABI_POS_BACKUP_ENV: bashPath(backupConfig), MYSQLDUMP_BIN: bashPath(dump),
    });
    assert.equal(created.status, 0, created.stderr);
    const artifact = created.stdout.trim().split(/\r?\n/).at(-1);

    const mysqlCapture = join(root, "imported.sql");
    const mysql = join(bin, "fake-mysql");
    writeFileSync(mysql, [
      "#!/usr/bin/env bash",
      `capture='${bashPath(mysqlCapture)}'`,
      'if [[ "$2" != -Nse ]]; then cat > "$capture"; exit; fi',
      'if [[ "$4" != restore_drill ]]; then exit 2; fi',
      'if [[ "$FAKE_EXISTING" == query_error ]]; then echo 0; exit 3; fi',
      'if [[ -s "$capture" ]]; then',
      // The restored schema also has a view, which must not count towards the dump.
      `  if [[ "$3" == *"table_type = 'BASE TABLE'"* ]]; then echo "$FAKE_TABLE_COUNT"; else echo $((FAKE_TABLE_COUNT + 1)); fi`,
      'elif [[ "$FAKE_EXISTING" == view && "$3" == *"BASE TABLE"* ]]; then echo 0',
      'elif [[ "$FAKE_EXISTING" == view && "$3" == *information_schema.tables* ]]; then echo 1',
      'elif [[ -n "$FAKE_EXISTING" && "$3" == *"information_schema.$FAKE_EXISTING"* ]]; then echo 1',
      'else echo 0; fi',
      "",
    ].join("\n"));
    chmodSync(mysql, 0o700);
    const restoreConfig = join(root, "restore.env");
    writeFileSync(restoreConfig, [
      `RESTORE_ROOT='${bashPath(restoreRoot)}'`, `PRODUCTION_APP_ROOT='${bashPath(app)}'`,
      "PRODUCTION_DB_DATABASE='production'", "RESTORE_DB_HOST='localhost'", "RESTORE_DB_PORT='3306'",
      "RESTORE_DB_DATABASE='restore_drill'", "RESTORE_DB_USERNAME='fixture'", "RESTORE_DB_PASSWORD='fixture'",
      "RESTORE_CONFIRMATION='REPLACE_EMPTY_DISPOSABLE_TARGET'", `MYSQL_BIN='${bashPath(mysql)}'`, "",
    ].join("\n"));
    chmodSync(restoreConfig, 0o600);

    const restore = (existing = "", tables = 7) => run(restoreScript, [artifact, nativeToolPath(key), bashPath(restoreConfig)], {
      FAKE_EXISTING: existing, FAKE_TABLE_COUNT: String(tables),
    });
    for (const existing of ["view", "tables", "routines", "events"]) {
      const refused = restore(existing);
      assert.notEqual(refused.status, 0, `Must refuse nonempty target (${existing})`);
      assert.match(refused.stderr, /Restore database must exist and be empty/);
      assert.equal(existsSync(mysqlCapture), false);
      assert.deepEqual(readdirSync(restoreRoot), []);
    }
    assert.notEqual(restore("query_error").status, 0, "A failed check must block import even if it prints zero");
    assert.equal(existsSync(mysqlCapture), false);
    assert.deepEqual(readdirSync(restoreRoot), []);

    const restored = restore();
    assert.equal(restored.status, 0, restored.stderr);
    assert.match(restored.stdout, /Isolated restore completed/);
    assert.match(readFileSync(mysqlCapture, "utf8"), /CREATE TABLE `orders`/);
    assert.doesNotMatch(readFileSync(mysqlCapture, "utf8"), /enable the sandbox mode/);
    assert.equal(readFileSync(join(restoreRoot, ".env.production-reference"), "utf8").includes("production"), true);
    assert.equal(readdirSync(restoreRoot).includes(".env"), false);
    const evidence = readFileSync(join(restoreRoot, "RESTORE_EVIDENCE.txt"), "utf8");
    assert.match(evidence, /revision=0123456789abcdef0123456789abcdef01234567/);
    assert.match(evidence, /database=restore_drill/);
    assert.match(evidence, /production_env_quarantined=true/);
    assert.match(evidence, /restored_tables=7/);

    writeFileSync(restoreConfig, readFileSync(restoreConfig, "utf8").replace(bashPath(restoreRoot), bashPath(join(root, "incomplete"))));
    rmSync(mysqlCapture);
    const incomplete = restore("", 6);
    assert.notEqual(incomplete.status, 0);
    assert.match(incomplete.stderr, /table count does not match/);
    assert.ok(!readdirSync(join(root, "incomplete")).includes("RESTORE_EVIDENCE.txt"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restore refuses the production database before decrypting", () => {
  const root = mkdtempSync(resolve(".test-restore-guard-"));
  try {
    const artifact = join(root, "missing.enc");
    const key = join(root, "key");
    const config = join(root, "restore.env");
    writeFileSync(artifact, "fixture");
    writeFileSync(`${artifact}.sha256`, "fixture");
    writeFileSync(key, "correct horse battery staple with 40 bytes\n");
    writeFileSync(config, [
      `RESTORE_ROOT='${bashPath(join(root, "restore"))}'`, `PRODUCTION_APP_ROOT='${bashPath(join(root, "production"))}'`,
      "PRODUCTION_DB_DATABASE='production'", "RESTORE_DB_HOST='localhost'", "RESTORE_DB_PORT='3306'",
      "RESTORE_DB_DATABASE='production'", "RESTORE_DB_USERNAME='fixture'", "RESTORE_DB_PASSWORD='fixture'",
      "RESTORE_CONFIRMATION='REPLACE_EMPTY_DISPOSABLE_TARGET'", "",
    ].join("\n"));
    chmodSync(key, 0o600);
    chmodSync(config, 0o600);
    const refused = run(restoreScript, [bashPath(artifact), bashPath(key), bashPath(config)]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Refusing to restore into the production database/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
