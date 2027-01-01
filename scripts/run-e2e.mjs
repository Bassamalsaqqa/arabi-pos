import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomInt } from "node:crypto";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import { origins, serverDiagnostics, withFixture } from "./e2e-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const backend = resolve(root, "backend");
const vite = resolve(root, "node_modules", "vite", "bin", "vite.js");
const cli = resolve(root, "node_modules", "@playwright", "test", "cli.js");
const built = process.env.E2E_BUILD === "1" || (process.env.CI && process.env.E2E_BUILD !== "0");

async function waitFor(role, url, attempts, signal) {
  let status = "unreachable";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) });
      await response.body?.cancel();
      if (response.ok) return;
      status = String(response.status);
    } catch {
      // The server may still be starting.
    }
    await delay(250, undefined, { signal });
  }
  throw new Error(`E2E startup failed role=${role} attempts=${attempts} lastHTTP=${status}`);
}

async function run({ phpEnv, clientEnv, playwrightEnv }) {
  const frontendEnv = {
    ...clientEnv,
    VITE_APP_ENV: built ? "production" : "staging",
    VITE_API_MODE: "remote",
    VITE_API_BASE_URL: "/api/v1",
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

  function start(role, command, args, cwd, env, server = false) {
    signal.throwIfAborted();
    const stream = command === "php" ? "stderr" : "stdout";
    const stdio = ["inherit", role === "api" ? "ignore" : "inherit", "inherit"];
    if (server) stdio[stream === "stdout" ? 1 : 2] = "pipe";
    const child = spawn(command, args, { cwd, env, stdio });
    const done = new Promise(resolveExit => {
      child.on("error", error => console.error(`E2E ${role} failed: ${error.code}`));
      child.once("exit", (code, termination) => {
        if (!signal.aborted && (server || code !== 0)) {
          console.error(`E2E unexpected exit role=${role} code=${code} signal=${termination}`);
        }
      });
      child.once("close", code => {
        children.delete(child);
        if (server) stop();
        resolveExit(code ?? 1);
      });
    });
    children.set(child, done);
    if (!server) return done;

    // Only probe a loopback address announced by our own listening child.
    return new Promise((ready, reject) => {
      const timeout = setTimeout(() => reject(new Error(`E2E ${role} server did not announce its port.`)), 30_000);
      const lines = createInterface({ input: child[stream] });
      const diagnostic = serverDiagnostics(console.error);
      lines.on("line", line => {
        if (role === "api") diagnostic(line);
        else process[stream].write(line + "\n");
        const match = /(?:Development Server \(|Local:\s+)http:\/\/127\.0\.0\.1:(\d+)[)/]/.exec(stripVTControlCharacters(line));
        if (match) {
          clearTimeout(timeout);
          ready(match[1]);
        }
      });
      done.then(() => {
        clearTimeout(timeout);
        reject(new Error(`E2E ${role} server stopped during startup.`));
      });
    });
  }

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    // An exclusively created, empty database never needs a destructive reset.
    for (const command of ["migrate", "app:seed-dev"]) {
      const status = await start(command, "php", ["artisan", command, "--no-interaction"], backend, phpEnv());
      if (status !== 0) return status;
    }
    if (built) {
      const status = await start("pos-build", process.execPath, [vite, "build"], root, frontendEnv);
      if (status !== 0) return status;
    }
    const menuConfig = ["--config", "menu/vite.config.ts"];
    const menuStatus = await start("menu-build", process.execPath, [vite, "build", ...menuConfig], root, frontendEnv);
    if (menuStatus !== 0) return menuStatus;
    // Isolate JIT from the hosted PHP server crash while retaining OPcache.
    const apiPort = await start("api", "php", ["-d", "display_errors=0", "-d", "opcache.jit=disable",
      "-d", "opcache.jit_buffer_size=0", "-S", "127.0.0.1:0", resolve(root, "scripts/e2e-server.php")],
      resolve(backend, "public"), { ...phpEnv(), LOG_CHANNEL: "stderr", LOG_LEVEL: "error", LOG_STDERR_FORMATTER: "E2eExceptionFormatter" }, true);
    frontendEnv.VITE_DEV_API_PROXY = "http://127.0.0.1:" + apiPort;
    // Vite preview supports port zero. Dev mode maps zero to the fixed
    // default, so choose a high port and fail if another process holds it.
    const serve = (role, options) => start(role, process.execPath,
      [vite, ...options, "--host", "127.0.0.1", "--port", options.length ? "0" : String(randomInt(32768, 61000)),
        "--strictPort"], root, frontendEnv, true);
    const [posPort, menuPort] = await Promise.all([
      serve("pos", built ? ["preview", "--config", "scripts/vite.e2e-preview.config.mjs"] : []),
      serve("menu", ["preview", ...menuConfig]),
    ]);
    playwrightEnv.E2E_PORTS = [apiPort, posPort, menuPort].join(",");
    const { api, pos, menu } = origins(playwrightEnv);
    await Promise.all([
      waitFor("api", api + "/api/v1/health", 60, signal),
      waitFor("pos", pos + "/login", 120, signal),
      waitFor("menu", menu, 120, signal),
    ]);
    const status = await start("playwright", process.execPath, [cli, "test", ...process.argv.slice(2)], root, playwrightEnv);
    return signal.aborted ? 1 : status;
  } finally {
    stop();
    await Promise.all(children.values());
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

process.exitCode = await withFixture(backend, process.env, run);
