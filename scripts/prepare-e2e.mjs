import { closeSync, existsSync, lstatSync, openSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

const backend = resolve(import.meta.dirname, "..", "backend");
const database = resolve(backend, "database", "e2e.sqlite");
if (existsSync(resolve(backend, "bootstrap", "cache", "config.php"))) {
  throw new Error("Clear cached Laravel configuration before preparing the isolated E2E database.");
}
if (!existsSync(database)) closeSync(openSync(database, "wx"));
const file = lstatSync(database);
if (!file.isFile() || file.nlink !== 1) throw new Error("E2E requires a private regular SQLite file.");

const env = {
  ...process.env,
  APP_ENV: "testing",
  DB_CONNECTION: "sqlite",
  DB_URL: "",
  DB_DATABASE: database,
  CACHE_STORE: "array",
  SESSION_DRIVER: "array",
  QUEUE_CONNECTION: "sync",
};

for (const args of [["artisan", "migrate:fresh", "--force"], ["artisan", "app:seed-dev"]]) {
  const result = spawnSync("php", args, { cwd: backend, env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
