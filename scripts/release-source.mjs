import { execFileSync } from "node:child_process";
import {
  copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Build both sites and the API from one immutable tree. Files in a developer's
// ignored public directory or Laravel runtime must never reach a release.
export function withReleaseSource(root, build) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const revision = git("rev-parse", "HEAD");
  if (!/^[a-f0-9]{40}$/.test(revision) || git("status", "--porcelain")) {
    throw new Error("Commit release changes first. A clean checkout is required.");
  }
  if (/^(120000|160000) /m.test(git("ls-tree", "-r", revision))) {
    throw new Error("Review linked assets or submodules before packaging.");
  }
  const work = mkdtempSync(join(tmpdir(), "pos-source-"));
  const source = join(work, "source");
  try {
    mkdirSync(source);
    const archive = join(work, "source.tar");
    git("archive", "--format=tar", "--output=" + archive, revision);
    execFileSync("tar", ["-xf", archive, "-C", source]);
    symlinkSync(join(root, "node_modules"), join(source, "node_modules"), "junction");
    build(source, revision);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function* files(root, prefix = "") {
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) yield* files(root, name + "/");
    else if (entry.isFile()) yield name;
    else throw new Error("Unexpected linked release file");
  }
}

export function copyBackend(source, dest, revision) {
  for (const dir of ["bootstrap/cache", "database/factories", "database/seeders", "resources/views",
    "storage/app/private", "storage/app/public", "storage/framework/cache/data", "storage/framework/sessions",
    "storage/framework/views", "storage/logs"]) {
    mkdirSync(join(dest, dir), { recursive: true });
  }
  const backend = join(source, "backend");
  const entries = new Set(["artisan", "composer.json", "composer.lock", "bootstrap/app.php",
    "bootstrap/providers.php", "resources/catalog-presets.json"]);
  for (const path of files(backend)) {
    if (!entries.has(path) && !/^(app|config|database\/migrations|routes)\/.+\.php$/.test(path)) continue;
    mkdirSync(dirname(join(dest, path)), { recursive: true });
    copyFileSync(join(backend, path), join(dest, path));
  }
  writeFileSync(join(dest, "REVISION"), revision + "\n");
}

export function checkWebFiles(root, menu) {
  if (!lstatSync(root).isDirectory()) throw new Error("Expected a web directory.");
  const shared = new Set(["index.html", ".htaccess", "api.php", "app-icon.svg", "favicon.ico", "favicon.svg",
    "site.webmanifest", "social-preview.jpg", "robots.txt", "IBMPlexSansArabic-OFL.txt", "Manrope-OFL.txt"]);
  for (const icon of ["apple-touch-icon", "icon-32", "icon-192", "icon-512", "maskable"]) shared.add("brand/" + icon + ".png");
  if (menu) {
    shared.add("social.php");
    shared.add("lucide-LICENSE.txt");
  }
  else for (const asset of ["AR-standard.svg", "EN-standard.svg", "AR-reverse.svg", "EN-reverse.svg", "mark.svg", "social-ar-wide.png"])
    shared.add("brand/" + asset);
  for (const name of files(root)) {
    if (shared.has(name) || /^assets\/[\w.-]+\.(?:js|css|woff2|jpg|png|svg|webp)$/.test(name)) continue;
    if (!menu && /^showcase\/[\w-]+\.(?:png|jpg|webp)$/.test(name)) continue;
    throw new Error("Unexpected file in the " + (menu ? "menu" : "POS") + " web root: " + name);
  }
}
