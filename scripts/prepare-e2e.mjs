import { closeSync, existsSync, openSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

const backend = resolve(import.meta.dirname, "..", "backend");
const database = resolve(backend, "database", "e2e.sqlite");
if (!existsSync(database)) closeSync(openSync(database, "w"));

const env = {
  ...process.env,
  APP_ENV: "testing",
  DB_CONNECTION: "sqlite",
  DB_DATABASE: database,
  CACHE_STORE: "array",
  SESSION_DRIVER: "array",
  QUEUE_CONNECTION: "sync",
};

for (const args of [["artisan", "migrate:fresh", "--force"], ["artisan", "app:seed-dev"]]) {
  const result = spawnSync("php", args, { cwd: backend, env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
