# Dependency Security

## Current Review

Reviewed on 2026-08-16.

- Composer audit: no advisories and no abandoned packages.
- `brace-expansion` DoS advisory: resolved. Installed versions are 1.1.18 and 5.0.8.
- React Router SPA redirect/XSS advisories affecting the previous 6.30.1 release: resolved by upgrading to React Router DOM 7.18.2.
- Verification after the Router major upgrade and menu-theme pass: TypeScript,
  production build, lint, 74 Vitest tests, and all 10 Playwright E2E workflows
  passed. GitHub Actions run `30739467844` also passed both Laravel database
  jobs.
- Production deployment verified on 2026-08-01 with SPA routes and API health returning HTTP 200.
- GitHub `actions/checkout` and `actions/setup-node` use the maintained v7
  releases verified from their official repositories on 2026-08-16, removing
  the previous Node-runtime deprecation annotation.

## Accepted React Router Advisory

`npm audit` reports `GHSA-qwww-vcr4-c8h2` against React Router 7.18.2. The advisory concerns React Server Components mode and server-action execution. Arabi POS is a static Vite browser SPA hosted as prebuilt files. It does not use React Router framework mode, RSC, server actions, SSR, or a Node application server, so the vulnerable execution path is absent.

There is no stable release currently outside both advisory groups: versions through 7.17 are affected by broader redirect/SPA advisories, while stable 7.18.2 is included in the RSC-only range. Downgrading to npm's suggested 7.11.0 would restore vulnerabilities relevant to browser navigation and is rejected.

This is a scoped risk acceptance, not an ignored alert. Recheck and upgrade when either condition occurs:

1. React Router publishes a stable version outside the affected RSC range.
2. The frontend architecture adopts RSC, framework mode, SSR, server actions, or a Node runtime.

Do not use `npm audit fix --force` for this advisory; its suggested downgrade is less safe for this application.
