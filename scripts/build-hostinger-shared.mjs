import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { checkWebFiles, copyBackend, withReleaseSource } from "./release-source.mjs";

const root = resolve(import.meta.dirname, "..");
const packages = resolve(root, ".build");
mkdirSync(packages, { recursive: true });
if (!lstatSync(packages).isDirectory()) throw new Error("Expected a local build directory.");
const destination = join(packages, "hostinger-shared");

withReleaseSource(root, (source, revision) => {
  const output = mkdtempSync(join(packages, ".assemble-"));
  try {
    assemble(source, revision, output);
    rmSync(destination, { recursive: true, force: true });
    renameSync(output, destination);
    console.log(`Hostinger package ${revision} ready: ${destination}`);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

function assemble(source, revision, output) {
  const publicHtml = join(output, "public_html");
  const menuPublicHtml = join(output, "menu_public_html");
  const backendOutput = join(output, "arabi-pos", "backend");
  const recoveryTools = join(output, "recovery-tools");

  const vite = join(root, "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(vite)) throw new Error("Dependencies are missing. Run npm ci first.");
  for (const options of [[], ["--config", "menu/vite.config.ts"]]) {
    execFileSync(process.execPath, [vite, "build", ...options], {
      cwd: source, stdio: "inherit",
      env: { ...process.env, VITE_APP_ENV: "production", VITE_API_MODE: "remote", VITE_API_BASE_URL: "/api/v1" },
    });
  }

  mkdirSync(publicHtml, { recursive: true });
  cpSync(join(source, "dist"), publicHtml, { recursive: true });
  mkdirSync(menuPublicHtml, { recursive: true });
  cpSync(join(source, "dist-menu"), menuPublicHtml, { recursive: true });

  const templateRoot = join(source, "deploy", "hostinger-shared");
  cpSync(join(templateRoot, "public_html.htaccess"), join(publicHtml, ".htaccess"));
  cpSync(join(templateRoot, "api-index.php"), join(publicHtml, "api.php"));
  cpSync(join(templateRoot, "api-index.php"), join(menuPublicHtml, "api.php"));
  cpSync(join(templateRoot, "menu.htaccess"), join(menuPublicHtml, ".htaccess"));
  cpSync(join(templateRoot, "menu-social.php"), join(menuPublicHtml, "social.php"));

  checkWebFiles(publicHtml, false);
  checkWebFiles(menuPublicHtml, true);
  copyBackend(source, backendOutput, revision);

  mkdirSync(recoveryTools, { recursive: true });
  for (const name of [
    "backup-checks.sh",
    "backup-encrypted.sh",
    "verify-encrypted-backup.sh",
    "restore-encrypted-backup.sh",
    "storage-report.php",
    "storage-report.sql",
    "backup.env.example",
    "restore.env.example",
  ]) {
    cpSync(join(templateRoot, name), join(recoveryTools, name));
    if (name.endsWith(".sh")) chmodSync(join(recoveryTools, name), 0o700);
  }

  cpSync(join(templateRoot, "backend.env.production.example"), join(output, "backend.env.production.example"));
  writeFileSync(
    join(output, "UPLOAD_LAYOUT.txt"),
    "Upload the CONTENTS of public_html/ directly to the subdomain document root.\n" +
      "For pos.palsync.net this is domains/palsync.net/public_html/pos/.\n" +
      "Upload arabi-pos/backend to domains/palsync.net/arabi-pos/backend, outside public_html.\n" +
      "Upload menu_public_html/ to the menu.palsync.net document root (domains/palsync.net/public_html/menu/).\n" +
      "Install recovery-tools/ under domains/palsync.net/arabi-pos/recovery-tools, outside public_html.\n" +
      "Do not upload a local .env. Follow docs/HOSTINGER_DEPLOYMENT.md.\n",
  );

  const required = [
    join(publicHtml, "index.html"),
    join(publicHtml, "brand/social-ar-wide.png"),
    join(publicHtml, ".htaccess"),
    join(publicHtml, "api.php"),
    join(menuPublicHtml, "index.html"),
    join(menuPublicHtml, ".htaccess"),
    join(menuPublicHtml, "api.php"),
    join(menuPublicHtml, "social.php"),
    join(menuPublicHtml, "social-preview.jpg"),
    join(menuPublicHtml, "lucide-LICENSE.txt"),
    join(backendOutput, "artisan"),
    join(backendOutput, "composer.json"),
    join(backendOutput, "composer.lock"),
    join(backendOutput, "bootstrap/app.php"),
    join(backendOutput, "resources/catalog-presets.json"),
    join(backendOutput, "routes/api.php"),
    join(backendOutput, "REVISION"),
    join(recoveryTools, "backup-checks.sh"),
    join(recoveryTools, "backup-encrypted.sh"),
    join(recoveryTools, "verify-encrypted-backup.sh"),
    join(recoveryTools, "restore-encrypted-backup.sh"),
    join(recoveryTools, "storage-report.php"),
    join(recoveryTools, "storage-report.sql"),
    join(recoveryTools, "backup.env.example"),
    join(recoveryTools, "restore.env.example"),
  ];
  for (const path of required) {
    if (!existsSync(path)) throw new Error(`Missing package output: ${relative(output, path)}`);
  }

  const html = readFileSync(join(publicHtml, "index.html"), "utf8");
  if (!html.includes("/assets/")) throw new Error("Frontend package does not reference built assets.");
  if (!html.includes('property="og:image"') || !html.includes('name="twitter:card"')) {
    throw new Error("Frontend package is missing social sharing metadata.");
  }
  const menuHtml = readFileSync(join(menuPublicHtml, "index.html"), "utf8");
  if (!menuHtml.includes("<!-- SOCIAL_META -->")) {
    throw new Error("Menu package is missing the server-side social metadata marker.");
  }
  for (const [name, content] of [["POS HTML", html], ["menu HTML", menuHtml]]) {
    if (content.includes("fonts.googleapis.com") || content.includes("fonts.gstatic.com")) {
      throw new Error(`${name} depends on an external Google Fonts runtime.`);
    }
  }
  for (const webRoot of [publicHtml, menuPublicHtml]) {
    const assetRoot = join(webRoot, "assets");
    for (const asset of readdirSync(assetRoot)) {
      if (!asset.endsWith(".css")) continue;
      const css = readFileSync(join(assetRoot, asset), "utf8");
      if (css.includes("fonts.googleapis.com") || css.includes("fonts.gstatic.com")) {
        throw new Error(`${relative(output, join(assetRoot, asset))} depends on an external Google Fonts runtime.`);
      }
    }
  }
  for (const webRoot of [publicHtml, menuPublicHtml]) {
    const headers = readFileSync(join(webRoot, ".htaccess"), "utf8");
    if (
      !headers.includes("Content-Security-Policy") ||
      !headers.includes("script-src 'self'") ||
      !headers.includes("object-src 'none'") ||
      !headers.includes("frame-ancestors 'none'") ||
      !headers.includes("Strict-Transport-Security") ||
      headers.includes("script-src 'self' 'unsafe-inline'") ||
      headers.includes("'unsafe-eval'") ||
      headers.includes("fonts.googleapis.com") ||
      headers.includes("fonts.gstatic.com")
    ) {
      throw new Error(`${relative(output, webRoot)} is missing the reviewed production security-header policy.`);
    }
  }
  if (
    existsSync(join(backendOutput, ".env")) ||
    existsSync(join(backendOutput, ".env.example")) ||
    existsSync(join(backendOutput, "vendor")) ||
    existsSync(join(backendOutput, "tests"))
  ) {
    throw new Error("Package contains forbidden local secrets or dependencies.");
  }
}
