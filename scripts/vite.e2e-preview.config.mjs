import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import appConfig from "../vite.config.ts";

// Match deploy/hostinger-shared/public_html.htaccess for the built POS only.
const fingerprint = /-[A-Za-z0-9_-]{8,}\.(?:js|css|jpg|jpeg|png|webp|woff2)$/;

export default defineConfig(env => mergeConfig(appConfig(env), {
  plugins: [{
    name: "e2e-preview-asset-cache",
    configurePreviewServer({ config, middlewares }) {
      const directory = resolve(config.root, config.build.outDir, "assets");
      // A missing script can fall back to the HTML shell. Only mark actual files.
      const assets = new Set(readdirSync(directory, { withFileTypes: true })
        .filter(entry => entry.isFile() && fingerprint.test(entry.name))
        .map(entry => "/assets/" + entry.name));

      middlewares.use((req, res, next) => {
        if ((req.method === "GET" || req.method === "HEAD") && !req.headers.range &&
            assets.has(req.url?.split("?", 1)[0])) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
        next();
      });
    },
  }],
}));
