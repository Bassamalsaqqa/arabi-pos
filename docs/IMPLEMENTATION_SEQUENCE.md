# Implementation Sequence

Phased plan to take the project from frozen frontend mock to production
backend without disrupting the current demo. Each phase ends with a
verifiable checkpoint. **No phase is started until the previous phase's
acceptance criteria pass.**

Frontend stays Vite/React/TypeScript. Backend scaffold is Laravel 12 + MySQL 8,
with Laravel 13 / PHP 8.3 required before broad production launch (see
[`BACKEND_PLANNING.md`](./BACKEND_PLANNING.md)).

---

## Phase 0 — Repo hygiene & contracts (DOC ONLY)

**Scope.** Freeze frontend behavior. Land docs: freeze, backend planning,
API contract, DB model, this sequence. Add `.env.example` for the future
SPA env vars (`VITE_API_BASE_URL`, `VITE_USE_MOCKS`). No runtime change.

**Files likely touched.** `docs/*`, `README.md`, `.env.example`.

**Acceptance criteria.**
- All five `docs/*.md` exist and link from README.
- `npm run build` / `lint` / `test` still green.
- No source files under `src/` modified except possibly a typo in a doc link.

**Verification.**
```bash
npm run build && npm run lint && npm run test
```

**Rollback risk.** Zero. Docs only.

**Do NOT.** Add backend code. Add Supabase. Touch `src/services/api/*`.

---

## Phase 1 — Backend skeleton

**Scope.** New `backend/` directory (or sibling repo) with Laravel 12
installed, `php artisan` working, MySQL connection configured, base
middleware stack, CORS for the SPA origin, Sanctum installed, health
endpoint `GET /api/v1/health` returning `{ status: "ok" }`.

**Files likely touched.** `backend/**` (new), `docker-compose.yml` if
containerizing locally.

**Acceptance criteria.**
- `php artisan migrate:fresh` runs against an empty DB without error.
- `curl http://localhost:8000/api/v1/health` returns 200.
- Phpunit base test passes.

**Verification.**
```bash
cd backend && php artisan test
curl -fsS http://localhost:8000/api/v1/health
```

**Rollback risk.** Low; backend lives in its own folder/repo.

**Do NOT.** Touch the frontend yet. Add domain logic before migrations exist.

---

## Phase 2 — Auth, users, store settings

**Scope.** Tables: `stores`, `users`. Endpoints: `/auth/login`,
`/auth/logout`, `/auth/me`, `/store`, `/store/settings`, `/users` CRUD.
Seeder for one demo store + owner. Sanctum tokens working.

**Files likely touched.** `backend/database/migrations/*`, `app/Models/{Store,User}.php`,
`app/Http/Controllers/Api/{AuthController,StoreController,UserController}.php`,
`routes/api.php`, `database/seeders/*`.

**Acceptance criteria.**
- Seeder creates one demo store + owner.
- `POST /auth/login` returns token; subsequent `GET /auth/me` works.
- All endpoints return shapes matching `API_CONTRACT_BACKEND_DRAFT.md`.
- Cross-store access returns 403.

**Verification.**
```bash
cd backend && php artisan test --filter=Auth
cd backend && php artisan test --filter=User
cd backend && php artisan test --filter=Store
```

**Rollback risk.** Low. Frontend not yet wired.

**Do NOT.** Wire the SPA to the backend yet. Implement other domains.

---

## Phase 3 — Catalog, products, inventory

**Scope.** Tables: `categories`, `products`, `modifier_groups`,
`modifier_options`, `product_modifier_groups`, `stock_movements`. All
endpoints under "Categories", "Products", "Modifier groups", "Stock
movements" in the API draft. Stock-movement insert + `products.stock_qty`
update wrapped in a single DB transaction.

**Files likely touched.** Migrations + models + controllers for each entity.
`app/Services/StockService.php` for movement+cache logic.

**Acceptance criteria.**
- Creating a stock movement updates `stock_qty` atomically.
- Negative resulting stock blocked (except `reason=correction`).
- Low-stock query returns expected products.
- Soft delete on product hides it from listing but preserves history.

**Verification.**
```bash
cd backend && php artisan test --filter=Product
cd backend && php artisan test --filter=Stock
cd backend && php artisan test --filter=Modifier
```

**Rollback risk.** Medium. Schema changes here are widely referenced later
— keep migrations reversible.

**Do NOT.** Couple recipe deduction yet.

---

## Phase 4 — POS orders, payments, refunds, voids

**Scope.** Tables: `orders`, `order_items`, `order_item_modifiers`,
`payments`. Endpoints: `POST /orders`, `POST /orders/{id}/complete`,
`POST /orders/{id}/refund`, `POST /orders/{id}/void`,
`GET /orders`, `GET /orders/{id}`. Server computes totals, writes `sale`
movements on complete, `return` movements on refund, reverses on void.
Receipt-number generator per store.

**Files likely touched.** Order model + service, refund/void services,
Form Requests for validation, policy classes.

**Acceptance criteria.**
- Sum-of-payments must equal total or 422.
- Refund line cannot exceed `original − alreadyRefunded(byOriginalLineId)`.
- Same-product duplicate lines refund independently (matches frontend test).
- Void writes `correction` reversal movements with note `void: <reason>`.
- All actions log to `audit_logs`.

**Verification.**
```bash
cd backend && php artisan test --filter=Order
cd backend && php artisan test --filter=Refund
cd backend && php artisan test --filter=Void
```

**Rollback risk.** High. Touches money. Run on a test DB only; deploy
behind a feature flag (`POS_BACKEND_ENABLED=false` initially).

**Do NOT.** Allow editing a completed order. Allow negative payments. Skip
the audit log.

---

## Phase 5 — Cash sessions & expenses

**Scope.** Tables: `cash_sessions`, `expenses`. Endpoints in the matching
sections of the API draft. Server enforces "one open session per cashier",
"cash payment requires open session", computes `expectedCash` at close.

**Files likely touched.** Cash session model/service, expense model/controller,
middleware `EnsureOpenCashSession` for cash-method endpoints.

**Acceptance criteria.**
- Closing a session computes `expectedCash` from cash payments + opening
  float − cash expenses − cash supplier payments.
- Cannot open second session while one is open for the same cashier.
- Cash expense without open session returns 422.

**Verification.**
```bash
cd backend && php artisan test --filter=CashSession
cd backend && php artisan test --filter=Expense
```

**Rollback risk.** Medium.

**Do NOT.** Couple session close to backups or report generation yet.

---

## Phase 6 — Suppliers, supplier bills, customer debts

**Scope.** Tables: `suppliers`, `supplier_bills`, `supplier_bill_payments`,
`customers`, `customer_debt_movements`. Endpoints per draft. Bill
recompute + status transition on every payment. Cash payments attach
`cash_session_id`.

**Files likely touched.** Supplier/bill/customer models + controllers,
`SupplierBillService::recomputeStatus`.

**Acceptance criteria.**
- Bill status transitions `unpaid → partial → paid` correctly.
- Overpayment blocked.
- Renaming a supplier reflects in bills list (live join), with snapshot
  fallback if supplier deleted.
- Customer debt totals match sum of charges − payments.

**Verification.**
```bash
cd backend && php artisan test --filter=Supplier
cd backend && php artisan test --filter=Bill
cd backend && php artisan test --filter=Debt
```

**Rollback risk.** Medium.

**Do NOT.** Auto-generate journal entries (out of MVP scope).

---

## Phase 7 — Reports

**Scope.** `/reports/daily`, `/reports/range`, `/reports/lowStock`. Read-only
aggregations using SQL (no in-app loops over large tables). `POST
/reports/export` enqueues a job that produces a CSV/PDF and stores it on disk
with a signed URL.

**Files likely touched.** `ReportService`, scheduled commands, queue worker,
storage disk config.

**Acceptance criteria.**
- Daily report numbers match a known-good seeded dataset within 0.01.
- Export job completes inside 10s for a 30-day window on the seed dataset.

**Verification.**
```bash
cd backend && php artisan test --filter=Report
cd backend && php artisan queue:work --once
```

**Rollback risk.** Low.

**Do NOT.** Compute reports on every request without caching.

---

## Phase 8 — Admin / SaaS

**Scope.** Tables: `tenants`, optional `tenant_subscriptions`,
`tenant_invoices`. Separate `super_admin` Sanctum guard.
`/admin/auth/login`, `/admin/tenants` CRUD, `/admin/tenants/{id}/impersonate`.
Impersonation issues a short-lived store-scoped token and writes
`tenant.impersonate` to `audit_logs`.

**Files likely touched.** Admin namespace controllers, separate guard config,
audit log middleware.

**Acceptance criteria.**
- Admin login fails with store-user creds and vice versa.
- Impersonation logs an audit entry and yields a token scoped to that store.

**Verification.**
```bash
cd backend && php artisan test --filter=Admin
```

**Rollback risk.** Medium (security surface). Disable in `.env` if unused.

**Do NOT.** Wire real billing without legal/financial sign-off.

---

## Phase 9 — Frontend wiring & deployment

**Scope.** Replace mock bodies in `src/services/api/*` with `httpClient`
calls one domain at a time. Keep `VITE_USE_MOCKS=true` as a global escape
hatch. Deploy backend to Hostinger VPS, SPA to a static host or same VPS
under a subdomain. CI runs both test suites.

**Files likely touched.** `src/services/api/*`, new `src/services/http.ts`,
`.env.example`, `vite.config.ts` proxy for local dev, deployment scripts
(`deploy.sh`, GitHub Actions).

**Acceptance criteria.**
- With `VITE_USE_MOCKS=false` and a running backend, the manual QA
  checklist in [`FRONTEND_DEMO_FREEZE.md`](./FRONTEND_DEMO_FREEZE.md) passes
  end-to-end against the real backend.
- With `VITE_USE_MOCKS=true`, the demo build still works offline.
- HTTPS configured. Auth tokens stored in `localStorage` (or cookie if we
  later add CSRF).

**Verification.**
```bash
npm run build && npm run lint && npm run test
cd backend && php artisan test
# smoke: hit /api/v1/health from the deployed SPA host
```

**Rollback risk.** Medium. Per-domain flags allow reverting one domain at
a time without redeploying the SPA.

**Do NOT.** Cut over all domains in a single release. Hard-code the API URL.
Drop the mock fallback before two consecutive successful production weeks.
