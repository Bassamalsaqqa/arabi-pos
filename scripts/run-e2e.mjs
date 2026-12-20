import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const database = resolve(root, "backend", "database", "e2e.sqlite");
const vite = resolve(root, "node_modules", "vite", "bin", "vite.js");
const built = process.env.E2E_BUILD === "1" || (process.env.CI && process.env.E2E_BUILD !== "0");
const frontendEnv = {
  ...process.env,
  VITE_APP_ENV: built ? "production" : "staging",
  VITE_API_MODE: "remote",
  VITE_API_BASE_URL: "/api/v1",
  VITE_DEV_API_PROXY: "http://127.0.0.1:8001",
};
if (built) {
  const result = spawnSync(process.execPath, [vite, "build"], { cwd: root, env: frontendEnv, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const api = spawn(
  "php",
  ["-S", "127.0.0.1:8001", "../vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php"],
  {
    cwd: resolve(root, "backend", "public"),
    env: {
      ...process.env,
      APP_ENV: "testing",
      DB_CONNECTION: "sqlite",
      DB_URL: "",
      DB_DATABASE: database,
      CACHE_STORE: "array",
      SESSION_DRIVER: "array",
      QUEUE_CONNECTION: "sync",
    },
    stdio: "inherit",
  },
);
const frontend = spawn(
  process.execPath,
  [vite, ...(built ? ["preview"] : []), "--host", "127.0.0.1", "--port", "4173", "--strictPort"],
  { cwd: root, env: frontendEnv, stdio: "inherit" },
);

async function waitForApi() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:8001/api/v1/health");
      if (response.ok) return;
    } catch {
      // The server may still be starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  throw new Error("E2E API did not become healthy within 15 seconds.");
}

async function waitForFrontend() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:4173/login");
      if (response.ok) return;
    } catch {
      // Vite may still be starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  throw new Error("E2E frontend did not become healthy within 30 seconds.");
}

function stopProcess(child) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

let exitCode = 1;
try {
  await Promise.all([waitForApi(), waitForFrontend()]);
  const cli = resolve(root, "node_modules", "@playwright", "test", "cli.js");
  const result = spawnSync(process.execPath, [cli, "test", ...process.argv.slice(2)], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
  exitCode = result.status ?? 1;
} finally {
  stopProcess(frontend);
  stopProcess(api);
}

process.exit(exitCode);
