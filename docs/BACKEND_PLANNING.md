# Backend Planning

Planning document. A minimal Laravel backend scaffold now exists under
`backend/`; the domain API remains unimplemented. This file captures the path
from the current frontend/mock build to a production backend.

## Stack options

| Stack                              | Pros                                                                 | Cons                                                          | Verdict for this project |
| ---------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------ |
| **Laravel 12 + MySQL** (Hostinger) | Mature, batteries-included, Eloquent, migrations, queues, Sanctum, Arabic-friendly community, easy on Hostinger VPS. | Heavier than raw PHP. Composer needed.                        | **Development scaffold** |
| Raw PHP + MySQL (PDO)              | Cheapest hosting, no framework lock-in, runs anywhere.               | You re-implement auth/migrations/validation/RBAC by hand. Maintenance debt grows fast. | Acceptable only for tiny scope; not recommended here. |
| CodeIgniter 4 + MySQL              | Lightweight, runs on cheap PHP hosts, simple MVC.                    | Smaller ecosystem than Laravel; less RBAC/queue tooling out of the box. | Acceptable fallback if Laravel feels heavy. Not preferred. |
| Node (NestJS / Express) + MySQL    | Same language as frontend, strong typing.                            | Hostinger Node support is weaker than PHP; deployment friction. | Skip for this audience.  |
| Supabase / Lovable Cloud           | Auth + DB + storage out of the box.                                  | Adds vendor dependency; user explicitly rejected.             | Out of scope.            |

### Why PHP/MySQL is acceptable for Hostinger-style deployment

- Hostinger Web hosting provides PHP and MySQL; exact PHP extensions, SSH,
  Composer, cron, and backup retention must be confirmed for the selected plan.
- Laravel can execute per request on shared hosting without a persistent app
  process. Vite builds locally or in CI because shared Web plans do not run Node.
- MySQL is the default DB; no extra cost.
- Arabic/UTF-8 (`utf8mb4`) is well-supported.
- The merchant audience (small Palestinian shops) typically already has cPanel/Hostinger accounts.

### When Laravel is better than raw PHP

Pick Laravel the moment you need any of:

- Migrations and seeders (you will).
- Eloquent relationships across stores, orders, items, payments (you will).
- Sanctum or Passport for token auth (you will).
- Form requests / validation rules (you will).
- Queues for receipt emails, daily report rollups, retries (you will, soon).
- Policies / Gates for role-based access (you will).

This project hits all six on day one. Laravel pays for itself.

### Is CodeIgniter acceptable?

Yes, as a fallback if Laravel is ruled out for hosting reasons. CI4 covers
routing, ORM-lite, validation, and migrations. You will hand-roll RBAC and
multi-tenant scoping more than in Laravel. Acceptable, not preferred.

## Recommended MVP choice

**Laravel 12 + MySQL-compatible persistence + Sanctum, deployed to Hostinger
shared Web hosting (PHP 8.2+) for the controlled MVP.**
Upgrade to Laravel 13 / PHP 8.3 before broad production launch. Frontend stays
as the current Vite/React SPA, served either
from the same Hostinger account (subdomain) or from a static host (Netlify /
Cloudflare Pages).

## Architecture

### API-first

- All endpoints live under `/api/v1/...` and return JSON.
- Auth via **Sanctum** bearer tokens issued at `/api/v1/auth/login`.
- The React SPA already calls `src/services/api/*`; we replace mock bodies
  with `fetch(...)` and keep the contracts intact. See
  [`API_CONTRACT_BACKEND_DRAFT.md`](./API_CONTRACT_BACKEND_DRAFT.md).
- CORS configured for the SPA origin only.
- Rate limit auth and POS write endpoints.
- Versioned: `/api/v1`. Breaking changes go to `/api/v2`.

### Authentication

- **Sanctum** personal-access tokens.
- `POST /auth/login` returns `{ token, user, store }`. Token sent as
  `Authorization: Bearer …` on every request.
- Password hashing via Laravel default (`bcrypt`).
- Optional **manager PIN** surface (already in frontend settings) enforced
  for refund/void/discount actions when `permissionMode = manager_pin_optional`.
- Optional 2FA later (TOTP via `pragmarx/google2fa-laravel`).

### Roles & permissions

For MVP, simple enum on `users.role` (`owner` / `manager` / `cashier`) plus a
**Spatie Permission** layer for granular abilities:

- `pos.sell`, `pos.discount`, `pos.refund`, `pos.void`
- `inventory.adjust`, `inventory.read`
- `catalog.write`
- `expenses.write`, `bills.pay`
- `reports.read`
- `users.manage`, `settings.manage`
- `admin.tenants.manage` (platform admin only)

`owner` gets all store-scoped permissions by default; `cashier` gets POS basics.
The frontend permission matrix maps 1:1.

### Tenant / store model

- Top-level tenant entity = **store** (single-store merchants are the 80% case).
- Multi-store merchants: add a `tenant_id` parent and have `stores.tenant_id`.
- Every business row carries `store_id`. A global `BelongsToStore` scope on
  Eloquent models filters by the authenticated user's `store_id`.
- Platform admin endpoints under `/api/v1/admin/...` bypass the scope and
  require the `admin.tenants.manage` ability + `super_admin` guard.

### Cash session model

- One `cash_sessions` row per open till. `status ∈ {open, closed}`.
- Opening float captured at open. Closing amount + expected cash + difference
  captured at close.
- Cash payments on orders, expenses, and supplier bills carry
  `cash_session_id`.
- Closing a session is allowed only when no held orders reference it.

### Inventory model

- `products.track_stock` toggles tracking.
- `stock_movements` is the **single source of truth** for on-hand quantity.
  Current `stock_qty` is a denormalized cache, refreshed via a model event
  after each movement insert (transactional).
- Reasons: `restock | correction | damage | waste | return | sale`.
- POS sale lines auto-create `sale` movements inside the order transaction.
- Refund lines auto-create `return` movements.
- Recipe deduction is **deferred**: stays a placeholder until the inventory
  phase explicitly enables it.

### Supplier / accounting model

- `suppliers` (per store).
- `supplier_bills` with `total`, `paid`, `remaining` (computed via DB trigger
  or model event from sum of payments).
- `supplier_bill_payments` carry `method ∈ {cash, card, transfer}` and
  optional `cash_session_id`.
- Status: `unpaid | partial | paid | overdue` (overdue is computed at read
  time from `due_date`).

### Order / refund / void model

- `orders` immutable after `status = completed` except for status transitions
  and refund/void metadata.
- `order_items` snapshot product name, unit price, modifiers — never refer
  back to live product columns for historical accuracy.
- Refund = a **new order** with `refund_of_order_id` set, negative totals,
  and each line's `refund_of_order_item_id` pointing at the original line.
  This matches the frontend contract exactly.
- Void = update on the original order: `status = voided`, `void_reason`,
  `voided_at`, `voided_by_user_id`. No financial reversal beyond the void
  flag (already-settled card payments are out of scope for MVP).
- Status transitions: `held → completed → {refunded, partially_refunded, voided}`.
- Trigger: completing an order writes `sale` stock movements and (if cash)
  links `cash_session_id`.

### Audit log model

- `audit_logs (id, store_id, user_id, action, entity_type, entity_id, before_json, after_json, ip, ua, created_at)`.
- Recorded for: refund, void, manager-PIN override, user role change,
  product price/cost change, stock adjustment, cash session close,
  supplier payment, settings change, tenant impersonation.

## Migration strategy: mock frontend → real backend

The frontend already isolates data access in `src/services/api/*`. Migration
is a **module-by-module body swap**, not a rewrite.

1. Stand up the Laravel backend with empty endpoints matching the contract.
2. Add an `apiBaseUrl` env var (`VITE_API_BASE_URL`).
3. Introduce a thin `httpClient` module (fetch wrapper + auth header + error
   normalization).
4. For each domain (auth → store → catalog → inventory → orders → cash →
   expenses → suppliers → debts → reports → admin), replace the mock body
   inside `src/services/api/<domain>.ts` with `httpClient` calls. Contracts
   in `src/types` are unchanged.
5. Keep `mockData.ts` available behind a `VITE_USE_MOCKS=true` flag so demos
   keep working offline.
6. Migrate one domain at a time. Each domain ships independently behind a
   feature flag in `httpClient` (e.g., `routesEnabled.orders`).
7. Tests in `src/test/*` continue to validate **frontend logic**; add a new
   `tests/Feature/*` set in Laravel for the API.

## What we are NOT doing in backend MVP

- Real card processing (Stripe, Lahza, etc.).
- Real receipt printing hardware integration.
- Real barcode scanner SDK; keyboard-wedge stays the contract.
- Recipe-based ingredient deduction (kept as a Phase 4+ option).
- Multi-currency conversion. ILS only at MVP.
- Per-store theming server-side. Theme settings stay client-tunable.
- Self-serve SaaS billing. Admin tenant CRUD only.
