# Arabi-POS

Arabic-first Point-of-Sale for small Palestinian businesses —
mini-markets, cafés, sandwich shops, bakeries, restaurants, and hybrid stores.

> **Status:** Production conversion in progress. Laravel identity, tenant/store
> administration, settings, users, catalog, modifiers, and inventory are
> implemented. Remote POS checkout, cash sessions, orders, customers, and debt
> charges are implemented; reversal and accounting workflows remain gated.
> No Supabase is used. This is not ready for merchant production data yet.

## Target businesses

- Retail / kiosks / mini-markets — barcode + SKU + stock-driven workflow.
- Cafés / restaurants / bakeries — modifiers, prepared items, ingredient hooks.
- Hybrid stores selling both retail goods and prepared items.

Configurable per-store via **Operating mode** (`retail` / `food_service` / `hybrid`)
and **Inventory mode** (`simple_stock` / `recipe_ingredients` / `both`).

## Tech stack

- React 18 + Vite 7 + TypeScript 5
- Tailwind CSS 3 + shadcn/ui (Radix primitives)
- TanStack Query for data caching
- React Router v6
- Vitest + Testing Library
- Lucide icons, Sonner toasts

## Setup

```bash
npm install
npm run dev      # http://localhost:8080
npm run build
npm run lint
npm run test
```

Default locale is Arabic (`ar`, RTL). Default currency is **ILS** (₪).
Toggle to English/LTR from the sidebar — both directions are first-class.

## Demo routes

| Route                | Page                                  |
| -------------------- | ------------------------------------- |
| `/login`             | Cashier sign-in (any creds work)      |
| `/`                  | Owner dashboard                       |
| `/pos`               | POS register (touch + barcode)        |
| `/orders`            | Orders, refunds, voids                |
| `/products`          | Product catalog + stock               |
| `/categories`        | Category manager                      |
| `/modifiers`         | Modifier groups                       |
| `/cash-sessions`     | Open / close till                     |
| `/reports`           | Daily report, breakdowns, mock export |
| `/expenses`          | Cash/card/transfer expenses           |
| `/supplier-bills`    | Suppliers + AP bills                  |
| `/customer-debts`    | Customer debts ledger                 |
| `/users`             | Users & permissions shell             |
| `/settings`          | Store + operating mode setup          |
| `/admin/login`       | Platform admin sign-in                |
| `/admin`             | SaaS demo (tenants, plans, MRR)       |

## Default permissions

Cashiers can perform refunds, voids, discounts, and close their own session
without manager approval. A "Manager PIN approval" surface exists in
**Settings → Roles** but is intentionally off by default — flip it later.

## Known mock limitations

- All data resets on full page reload (kept in module-level arrays).
- Held tickets, favorites, layout choice persist via `localStorage`.
- Receipts print via the browser's print dialog (`@page 80mm`).
- Barcode "scanning" is a UI demo — no camera, no scanner integration.
- Recipe-ingredient deduction is a placeholder, not implemented.
- Export (CSV/PDF/Print) on reports is a stub that toasts "mock only".
- Admin "impersonate" simply opens the demo store — no real tenant switch.
- No real auth, no real payments, no Stripe, no email.

## Architecture rules

See `AGENTS.md`. Short version:

- UI imports business data through `src/services/api` only.
- `src/services/api/mockData.ts` is the single source of mock data — never imported by pages.
- Domain contracts live in `src/types`.
- Direction is centralized in `src/i18n/I18nProvider.tsx`; use logical Tailwind utilities (`ms`, `me`, `ps`, `pe`, `start`, `end`, `border-s`, `border-e`).

## Documentation

- [`docs/LOCAL_DEVELOPMENT.md`](docs/LOCAL_DEVELOPMENT.md) — local services, development credentials, and reset procedure.
- [`docs/PRODUCTION_READINESS.md`](docs/PRODUCTION_READINESS.md) — production assessment, decisions, blockers, and release gates.
- [`docs/PRODUCTION_ROADMAP.md`](docs/PRODUCTION_ROADMAP.md) — executable conversion plan from mock frontend to pilot.
- [`docs/HOSTINGER_DEPLOYMENT.md`](docs/HOSTINGER_DEPLOYMENT.md) — same-origin Hostinger VPS deployment target.
- [`docs/NEXT_SESSION.md`](docs/NEXT_SESSION.md) — durable handoff and exact resume point for future implementation passes.
- [`docs/FRONTEND_DEMO_FREEZE.md`](docs/FRONTEND_DEMO_FREEZE.md) — current frontend snapshot, mock limits, manual QA checklist.
- [`docs/BACKEND_PLANNING.md`](docs/BACKEND_PLANNING.md) — recommended stack, auth/RBAC, tenant/cash/inventory/order models.
- [`docs/API_CONTRACT_BACKEND_DRAFT.md`](docs/API_CONTRACT_BACKEND_DRAFT.md) — draft REST contract for the future backend.
- [`docs/DATABASE_MODEL_DRAFT.md`](docs/DATABASE_MODEL_DRAFT.md) — draft MySQL schema, indexes, soft-delete strategy.
- [`docs/IMPLEMENTATION_SEQUENCE.md`](docs/IMPLEMENTATION_SEQUENCE.md) — phased plan from frozen mock to production backend.
- [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) — original frontend-side service contracts.
