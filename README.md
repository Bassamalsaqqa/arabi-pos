# Arabi POS

Arabic-first, multi-store point-of-sale software for retail, food-service, and
hybrid businesses. The app supports Arabic RTL and English LTR while rendering
all numbers with Western digits.

## Status

The React frontend and Laravel JSON API are implemented for the current MVP
contract. Remote mode covers identity, tenant/store administration, catalog,
inventory, cash sessions, POS checkout, refunds/voids, customers/debts,
expenses, suppliers/bills, daily reports, and platform billing administration.

Production runtime and Hostinger deployment assets are implemented, but the app
is not approved for client data until the external staging, restore, rollback,
hardware, accessibility, and controlled-pilot gates in
`docs/PRODUCTION_CHECKLIST.md` pass. No Supabase is used.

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

- [`docs/LOCAL_DEVELOPMENT.md`](docs/LOCAL_DEVELOPMENT.md)
- [`docs/PRODUCTION_READINESS.md`](docs/PRODUCTION_READINESS.md)
- [`docs/PRODUCTION_ROADMAP.md`](docs/PRODUCTION_ROADMAP.md)
- [`docs/PRODUCTION_CHECKLIST.md`](docs/PRODUCTION_CHECKLIST.md)
- [`docs/PRODUCTION_VALIDATION_2026-07-23.md`](docs/PRODUCTION_VALIDATION_2026-07-23.md)
- [`docs/SMALL_BUSINESS_POS_GAP_ANALYSIS.md`](docs/SMALL_BUSINESS_POS_GAP_ANALYSIS.md)
- [`docs/POS_GLOBAL_BENCHMARK_2026-07-23.md`](docs/POS_GLOBAL_BENCHMARK_2026-07-23.md)
- [`docs/PRODUCT_IMPLEMENTATION_ROADMAP.md`](docs/PRODUCT_IMPLEMENTATION_ROADMAP.md)
- [`docs/REGISTER_AND_APPROVAL_CONTRACT.md`](docs/REGISTER_AND_APPROVAL_CONTRACT.md)
- [`docs/CONTROLLED_DISCOUNTS.md`](docs/CONTROLLED_DISCOUNTS.md)
- [`docs/HOSTINGER_DEPLOYMENT.md`](docs/HOSTINGER_DEPLOYMENT.md)
- [`docs/HOSTINGER_VPS_DEPLOYMENT.md`](docs/HOSTINGER_VPS_DEPLOYMENT.md)
- [`docs/NEXT_SESSION.md`](docs/NEXT_SESSION.md)
- [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md)
- [`docs/API_CONTRACT_BACKEND_DRAFT.md`](docs/API_CONTRACT_BACKEND_DRAFT.md)
- [`docs/DATABASE_MODEL_DRAFT.md`](docs/DATABASE_MODEL_DRAFT.md)
