import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withFixture } from "./e2e-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const backend = resolve(root, "backend");
const vite = resolve(root, "node_modules", "vite", "bin", "vite.js");
const cli = resolve(root, "node_modules", "@playwright", "test", "cli.js");
const built = process.env.E2E_BUILD === "1" || (process.env.CI && process.env.E2E_BUILD !== "0");

async function waitFor(url, attempts, signal) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // The server may still be starting.
    }
    await delay(250, undefined, { signal });
  }
  throw new Error(`E2E server did not become healthy at ${url}.`);
}

async function run({ phpEnv, clientEnv, playwrightEnv }) {
  const frontendEnv = {
    ...clientEnv,
    VITE_APP_ENV: built ? "production" : "staging",
    VITE_API_MODE: "remote",
    VITE_API_BASE_URL: "/api/v1",
    VITE_DEV_API_PROXY: "http://127.0.0.1:8001",
  };
  const children = new Map();
  const controller = new AbortController();
  const { signal } = controller;

  function stop() {
    if (signal.aborted) return;
    controller.abort();
    for (const child of children.keys()) {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue;
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
      } else {
        child.kill("SIGTERM");
        setTimeout(() => {
          if (children.has(child)) child.kill("SIGKILL");
        }, 5000).unref();
      }
    }
  }

  function start(command, args, cwd, env, server = false) {
    signal.throwIfAborted();
    const child = spawn(command, args, { cwd, env, stdio: "inherit" });
    const done = new Promise(resolveExit => {
      child.on("error", error => console.error(`E2E ${command} failed: ${error.code}`));
      child.once("close", code => {
        children.delete(child);
        if (server) stop();
        resolveExit(code ?? 1);
      });
    });
    children.set(child, done);
    return done;
  }

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    // An exclusively created, empty database never needs a destructive reset.
    for (const command of ["migrate", "app:seed-dev"]) {
      const status = await start("php", ["artisan", command, "--no-interaction"], backend, phpEnv());
      if (status !== 0) return status;
    }
    if (built) {
      const status = await start(process.execPath, [vite, "build"], root, frontendEnv);
      if (status !== 0) return status;
    }
    start("php", ["-S", "127.0.0.1:8001", "../vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php"],
      resolve(backend, "public"), phpEnv(), true);
    start(process.execPath, [vite, ...(built ? ["preview", "--config", "scripts/vite.e2e-preview.config.mjs"] : []), "--host", "127.0.0.1", "--port", "4173", "--strictPort"],
      root, frontendEnv, true);
    await Promise.all([
      waitFor("http://127.0.0.1:8001/api/v1/health", 60, signal),
      waitFor("http://127.0.0.1:4173/login", 120, signal),
    ]);
    const status = await start(process.execPath, [cli, "test", ...process.argv.slice(2)], root, playwrightEnv);
    return signal.aborted ? 1 : status;
  } finally {
    stop();
    await Promise.all(children.values());
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

process.exitCode = await withFixture(backend, process.env, run);
