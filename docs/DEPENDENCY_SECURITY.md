# Dependency Security

## Current Review

Reviewed on 2026-08-16.

- Composer audit: no advisories and no abandoned packages.
- npm audit: no advisories.
- Compatible maintenance refresh: Laravel 12.66.0, Sanctum 4.3.3,
  Playwright 1.62.1, React Query 5.101.4, TypeScript 5.9.3, current Radix
  primitives, and related patch/minor tooling. React 19, Vite 8, Tailwind 4,
  Zod 4, and other major migrations remain deliberately deferred.
- Browserslist `caniuse-lite` is current at 1.0.30001809 with no target-browser
  changes.
- August transitive advisories are resolved in the lockfiles: `nanoid`
  3.3.18, `js-yaml` 4.3.1, `brace-expansion` 5.0.9, `undici` 7.29.0,
  `guzzlehttp/guzzle` 7.15.3, and `league/commonmark` 2.10.0.
- React Router SPA redirect/XSS advisories affecting the previous 6.30.1 release: resolved by upgrading to React Router DOM 7.18.2.
- Verification after the maintenance refresh: TypeScript, zero-warning lint,
  Hostinger package build, 80 Vitest tests, 8 operational/recovery tests, 86
  SQLite tests/878 assertions, 86 MariaDB 10.4 tests/878 assertions, isolated
  concurrent checkout/5 assertions, and all 11 Playwright workflows passed.
  GitHub Actions run `30739467844` remains the last hosted MySQL 8.4 evidence.
- Production deployment at `9ed1947` verified on 2026-08-16 with POS/menu
  routes, API and database health returning HTTP 200. POS/menu fonts are now
  provided by operating-system stacks, eliminating the failed third-party font
  requests observed during the first post-refresh browser check.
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
