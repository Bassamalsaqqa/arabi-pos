import { randomBytes } from "node:crypto";
import {
  closeSync, lstatSync, mkdtempSync, openSync, realpathSync, rmdirSync, unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

function checkConfig(path) {
  // lstat also rejects a dangling symlink, unlike existsSync.
  if (lstatSync(path, { throwIfNoEntry: false })) {
    throw new Error("E2E requires uncached Laravel configuration.");
  }
}

function privateEntry(stat) {
  return !process.getuid || (stat.uid === BigInt(process.getuid()) && (stat.mode & 0o077n) === 0n);
}

function identity(directory, database) {
  const dir = lstatSync(directory, { bigint: true });
  const file = lstatSync(database, { bigint: true });
  if (!dir.isDirectory() || !file.isFile() || file.nlink !== 1n ||
      !privateEntry(dir) || !privateEntry(file) || realpathSync(database) !== database) {
    throw new Error("E2E requires a private regular SQLite fixture.");
  }
  return [dir.dev, dir.ino, file.dev, file.ino].join(":");
}

// Workers receive a temporary directory name and file identity, never an arbitrary DB path.
export function fixturePath({ E2E_DIR, E2E_ID }) {
  if (!/^arabi-pos-e2e-[a-zA-Z0-9]{6}$/.test(E2E_DIR)) throw new Error("Invalid E2E fixture directory.");
  const directory = join(realpathSync(tmpdir()), E2E_DIR);
  const database = join(directory, "e2e.sqlite");
  if (identity(directory, database) !== E2E_ID) throw new Error("E2E fixture was replaced.");
  return database;
}

// Direct Playwright discovery keeps the original development defaults.
// A runner may pass numeric ports only alongside its own private fixture.
export function origins(env = process.env) {
  if (env.E2E_PORTS !== undefined) fixturePath(env);
  const ports = (env.E2E_PORTS ?? "8001,4173,4174").split(",");
  if (ports.length !== 3 || new Set(ports).size !== 3 ||
      ports.some(value => !/^[1-9]\d{3,4}$/.test(value) || +value < 1024 || +value > 65535))
    throw new Error("Invalid E2E ports.");
  const [api, pos, menu] = ports.map(port => "http://127.0.0.1:" + port);
  return { api, pos, menu };
}

export async function withFixture(backend, inherited, run) {
  if (Object.keys(inherited).some(key => key.toUpperCase() === "APP_CONFIG_CACHE")) {
    throw new Error("Unset APP_CONFIG_CACHE before running E2E with uncached configuration.");
  }
  const cache = join(backend, "bootstrap/cache/config.php");
  checkConfig(cache);
  const clientEnv = Object.fromEntries(Object.entries(inherited).filter(([key]) =>
    !/^(APP_KEY$|APP_PREVIOUS_KEYS$|DB_|E2E_DIR$|E2E_ID$|E2E_PORTS$|PHP_CLI_SERVER_WORKERS$)/i.test(key)));
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "arabi-pos-e2e-"));
  const database = join(directory, "e2e.sqlite");
  let playwrightEnv;
  try {
    closeSync(openSync(database, "wx", 0o600));
    playwrightEnv = { ...clientEnv, E2E_DIR: basename(directory), E2E_ID: identity(directory, database) };
    const env = {
      ...clientEnv,
      APP_ENV: "testing",
      APP_DEBUG: "false",
      APP_KEY: "base64:" + randomBytes(32).toString("base64"),
      APP_PREVIOUS_KEYS: "",
      // Pin this even when a local .env specifies a different cache.
      APP_CONFIG_CACHE: join(directory, "config.php"),
      DB_CONNECTION: "sqlite",
      DB_URL: "",
      DB_DATABASE: database,
      CACHE_STORE: "array",
      SESSION_DRIVER: "array",
      QUEUE_CONNECTION: "sync",
    };
    function phpEnv() {
      checkConfig(cache);
      checkConfig(env.APP_CONFIG_CACHE);
      fixturePath(playwrightEnv);
      return env;
    }
    return await run({ phpEnv, clientEnv, playwrightEnv });
  } finally {
    // Never recursively remove an unexpected file or a replaced fixture.
    if (playwrightEnv) {
      fixturePath(playwrightEnv);
      // SQLite can leave a journal when a write is interrupted.
      for (const suffix of ["-journal", "-shm", "-wal"]) {
        const path = database + suffix;
        const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
        if (file?.isFile() && file.nlink === 1n && privateEntry(file)) unlinkSync(path);
      }
      unlinkSync(database);
    }
    rmdirSync(directory);
  }
}

// PHP's development server also prints request paths, warning text and traces.
// Admit only complete, bounded metadata records from our test formatter.
export function serverDiagnostics(write) {
  const seen = new Set();
  return line => {
    if (seen.size >= 12 || line.length > 400 || seen.has(line)) return;
    if (!/^E2E_RUNTIME memory_limit=-?\d+ opcache=[01] jit=[01]$/.test(line) &&
        !/^E2E_EXCEPTION (?:GET|POST|PATCH|PUT|DELETE|unknown) (?:api\/v1\/[\w{}/-]+|unknown) [\w\\]+ (?:[A-Z0-9]{5}\/\d+|-) (?:backend\/app\/[\w/]+\.php:\d+|-)$/.test(line)) return;
    seen.add(line);
    write(line);
  };
}
