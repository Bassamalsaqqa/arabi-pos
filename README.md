# Arabi POS

Arabic-first, multi-store point-of-sale software for retail, food-service, and
hybrid businesses. The app supports Arabic RTL and English LTR while rendering
all numbers with Western digits.

## Status

The React frontend and Laravel JSON API are implemented for the current MVP
contract. Remote mode covers identity, tenant/store administration, catalog,
inventory, cash sessions, POS checkout, refunds/voids, customers/debts,
expenses, suppliers/bills, daily reports, and platform billing administration.

Production runtime is deployed on Hostinger and the software/CI baseline is
green. The app is approved for demos and internal acceptance, and is ready for
a controlled one-store pilot after the credential, monitoring, restore,
hardware, legal, and bilingual device gates in
`docs/PRODUCTION_CHECKLIST.md` pass. Broad client onboarding remains blocked
until seven operating days reconcile. No Supabase is used.

## Stack

- React 18, Vite 7, TypeScript 5
- Tailwind CSS 3 and shadcn/Radix primitives
- TanStack Query, React Router, Vitest, Playwright
- Laravel 12, Sanctum, MySQL-compatible persistence
- Hostinger shared Web hosting: Apache/PHP per request and MySQL

## Local Development

The repository does not belong in XAMPP `htdocs`. Run Laravel and Vite directly;
XAMPP is useful only for local MariaDB compatibility checks.

```bash
npm ci
cd backend && composer install && cd ..
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
```

See `docs/LOCAL_DEVELOPMENT.md` for database setup, service commands, and local
development credentials. Mock mode remains available only when explicitly
selected for demos/tests; production remote mode fails closed.

## Architecture

- UI business data is accessed only through `src/services/api`.
- Shared contracts live in `src/types`.
- Laravel derives tenant/store scope from the authenticated token.
- Checkout and financial retries use transactional idempotency controls.
- Order items and costs are immutable sale-time snapshots.
- Direction is centralized in `src/i18n/I18nProvider.tsx`.
- Browser preferences are scoped by tenant/store/user.

Read `AGENTS.md` before changing architecture or production behavior.

## Documentation

Start with [`docs/README.md`](docs/README.md). It links the canonical readiness,
roadmap, API, workflow, development, deployment, security, and acceptance
documents. Historical implementation detail is available through Git history.
