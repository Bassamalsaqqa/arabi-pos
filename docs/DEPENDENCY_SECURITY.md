# Dependency Security

## Current Review

Reviewed on 2026-08-16.

- Composer audit: no advisories and no abandoned packages.
- npm audit: no advisories.
- August transitive advisories are resolved in the lockfiles: `nanoid`
  3.3.18, `js-yaml` 4.3.1, `brace-expansion` 5.0.9, `undici` 7.29.0,
  `guzzlehttp/guzzle` 7.15.3, and `league/commonmark` 2.10.0.
- React Router SPA redirect/XSS advisories affecting the previous 6.30.1 release: resolved by upgrading to React Router DOM 7.18.2.
- Verification after the production hardening pass: TypeScript, production
  build, lint, 80 Vitest tests, 3 monitor tests, 84 Laravel tests, and all 10
  Playwright E2E workflows passed. GitHub Actions run `30739467844` remains the
  last hosted MySQL evidence.
- Production deployment verified on 2026-08-16 with POS/menu routes, API and
  database health returning HTTP 200.
- GitHub `actions/checkout` and `actions/setup-node` use the maintained v7
  releases verified from their official repositories on 2026-08-16, removing
  the previous Node-runtime deprecation annotation.

No dependency advisory is currently accepted or suppressed. Use non-breaking
updates first; never use `npm audit fix --force` without reviewing the proposed
major-version changes and rerunning every release gate.

GitHub reported 16 alerts before this lockfile refresh. Local npm and Composer
audits, the production Composer audit, and Dependabot are clean afterward.
Automatic hosted execution is paused while Actions billing is unavailable;
the workflows remain manually dispatchable.
