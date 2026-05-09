# SaaS Frontend Context (mock)

Locked decisions for the multi-tenant POS frontend. Frontend/mock only — no
backend, Supabase or database is wired in this phase.

## Login model

All clients use the same app URL. Login form requires:

1. `companyCode` — slug-style identifier of the tenant (e.g. `abu-khalaf`).
2. `username` — case-insensitive.
3. `password` — accepted as long as it is non-empty (mock).

Auth helpers live in `src/services/api/auth.ts`:

- `login(companyCode, username, password, rememberCompany?)` — throws
  `InvalidCredentialsError` for bad code/user, `TenantSuspendedError` for
  suspended tenants.
- `selectStore(storeId)` — switches the active branch.
- `current()` — restores session from `localStorage`.
- `rememberedCompanyCode()` — used to prefill the login form.

## Tenant / Store / User model

- **Tenant** = company. UI label: "company / business account".
- **Store** = branch inside a tenant. UI label: "branch".
- **User** belongs to a tenant and may have access to one or more stores via
  `storeIds` (defaults to `[storeId]`).

A user with multiple accessible stores is sent to `/select-store` after
login; a user with one store is sent straight to `/pos`.

## Store scoping

All business APIs (`categories`, `products`, `modifiers`, `cashSessions`,
`orders`, `expenses`, `supplierBills`, `customerDebts`, `reports`) read
the active store id from `getCurrentStoreId()` in `src/services/api/_utils.ts`.
Switching branches via `auth.selectStore` therefore re-scopes every list.

`api.store.getCurrentStore()` returns the currently selected branch (or the
legacy `STORE_ID` fallback before login).

User APIs (`api.store.listUsers/createUser/updateUser/setUserActive`) are
tenant-scoped:

- owner/manager see all users in their tenant.
- cashier sees only themselves.
- new users default to `tenantId = current tenant`, `storeId = selected
  store`, `storeIds = [selectedStore]` unless explicitly provided.

## localStorage session keys

Defined in `src/services/api/_utils.ts → SESSION_KEYS`:

| Key                       | Purpose                                |
| ------------------------- | -------------------------------------- |
| `pos.currentTenantId`     | Active tenant id                       |
| `pos.currentStoreId`      | Active branch id                       |
| `pos.currentUserId`       | Logged-in user id                      |
| `pos.rememberedCompanyCode` | Prefill for the login form           |

## Mock demo credentials

Password for all demo users is `password`.

| Company code      | Username  | Notes                                   |
| ----------------- | --------- | --------------------------------------- |
| `abu-khalaf`      | `owner`   | Pro plan, **2 branches** → /select-store|
| `abu-khalaf`      | `manager` | Same two branches                       |
| `abu-khalaf`      | `cashier` | Single branch (Main)                    |
| `demo-cafe`       | `owner`   | Trial plan, single branch               |
| `suspended-shop`  | `owner`   | **Blocked** at login (suspended)        |

Default currency for all seeded stores is `ILS`.

## Branch switch behavior

The sidebar shows a compact `BranchSwitcher`:

- Always shows tenant name + current branch.
- If the user has more than one accessible branch, opens a dropdown.
- Picking a branch:
  1. Clears known POS-local caches (`pos.heldCarts*`, `pos.cart*`,
     `pos.favorites*`).
  2. Calls `auth.selectStore(storeId)`.
  3. Invalidates all React Query queries.
  4. Navigates to `/pos`.

## Known mock limitations

- Passwords are never validated.
- Roles and abilities are derived locally — no server check.
- Nothing prevents tampering with `localStorage` to escalate access.
- Cross-tenant isolation is enforced only by client-side filters.
- No audit log, no rate limiting, no token refresh.
- `STORE_ID` (`store_1`) remains as a back-compat fallback so unit tests and
  pre-login UI keep working; remove it once a real backend is wired.

## What the backend must enforce later

- Real password hashing + authentication.
- Tenant status check (suspended → 403).
- Server-side store scoping on every list/mutation.
- Role/ability checks on every protected mutation.
- Tenant-scoped user CRUD; deny cross-tenant reads/writes.
- Token rotation, session expiry, audit logging.

## Admin-created tenant flow

Platform admin (`/admin`) can create new tenants via the "Create company"
sheet. Submitting calls `api.admin.createTenant(payload)` which mutates the
shared mock arrays:

- a new `Tenant` (defaults: `billingMode: "manual"`, `monthlyRevenue: 0`).
- one initial `Store` (currency `ILS`, default settings via `makeStore`).
- one `User` with `role: "owner"` whose `storeIds` contains the new store.

After creation, the tenant is immediately loginable via `/login` with its
company code + owner username (any non-empty password). Suspended tenants
created from admin remain blocked at login.

`api.admin.updateTenant`, `createTenantStore`, `listTenantStores`,
`listTenantUsers`, `getTenantDetails`, `getTenantUsage`, `getPlanLimits`
back the rest of the admin lifecycle UI. New branches grant access to every
existing tenant owner/manager.

## Mock password behavior

`createTenant` does not store a password. `auth.login` accepts any non-empty
string. Real password hashing/validation must be added by the backend.

## Plan limits

Limits are advisory in the mock — the UI only shows a warning badge when
exceeded; nothing is blocked at creation time.

| Plan  | Branches | Users |
| ----- | -------- | ----- |
| trial | 1        | 3     |
| basic | 1        | 5     |
| pro   | 3        | 20    |

## Branch creation behavior

Defaults: `currency: "ILS"`, locale `ar`, `branchType: "other"` if not set.
Owner and manager users in the same tenant automatically gain access to the
new branch (`storeIds` is appended).

## Known limitations (admin lifecycle)

- Plan limits are not enforced (warning only).
- Only an owner user is auto-created — additional users must be added later.
- `branchType` and `businessType` are cosmetic; no business logic is bound.
- Owner email is not validated.
- `monthlyRevenue` is mock-only and never recalculated from orders.

## Starter presets (onboarding)

`createTenant` and `createTenantStore` accept an optional `preset` field
(`blank` | `cafe` | `market` | `bakery`). Non-blank presets seed a small
set of categories and products via `buildPresetSeed()` so a new branch is
not visually empty after creation.

- `cafe` → Hot drinks, Cold drinks, Snacks
- `market` → Beverages, Snacks, Dry goods
- `bakery` → Bread, Pastries, Cakes
- `blank` → no seed (empty-state UI guides the owner)

`api.admin.listTenantBranchStats(tenantId)` returns `{store, productsCount,
ordersCount, usersCount}` for the admin tenant detail UI.

### Empty-branch UX

- POS product grid: "No products yet" + hint to add products / pick preset.
- Products page: empty state with an "Add product" CTA.
- Dashboard: warning card when the active branch has zero products.

### Known limitations (presets)

- Presets are mock content; product images reuse existing assets.
- No modifier groups are seeded by presets.
- Preset choice is not stored on the branch after creation.

## Platform admin control panel

The admin area is now a multi-route shell (`AdminShell`) wrapping every
admin page with a shared dark top bar and horizontal sub-nav.

### Admin routes

- `/admin/login` — public admin login
- `/admin` — `AdminOverviewPage` (tenants/subs/MRR/recent activity)
- `/admin/tenants` — `AdminDashboardPage` (tenant lifecycle: create, edit,
  add branch, suspend/activate; tenant detail drawer now also shows
  current subscription, latest 3 invoices, and latest 3 audit logs)
- `/admin/plans` — `AdminPlansPage` (trial/basic/pro plans, edit limits)
- `/admin/subscriptions` — `AdminSubscriptionsPage` (filter, change plan,
  extend, pause, resume, cancel)
- `/admin/invoices` — `AdminInvoicesPage` (manual ILS invoices, mark paid,
  void)
- `/admin/audit` — `AdminAuditPage` (chronological log)

All admin routes are wrapped by `AdminProtectedRoute`.

### Plans (`api.platform.listPlans/updatePlan`)

`PlanDefinition`: `{ code: trial|basic|pro, monthlyPrice, yearlyPrice (ILS),
maxBranches, maxUsers, maxProducts?, features[], active }`. Editing in the
UI mutates mock data only.

### Subscriptions (`api.platform.*`)

`Subscription` fields: `status` (`trialing|active|past_due|suspended|
cancelled|expired`), `startsAt`, `trialEndsAt?`, `currentPeriodStartsAt`,
`currentPeriodEndsAt`, `renewsAt?`, `cancelledAt?`, `billingStatus`.

- `createInitialSubscription` runs automatically on `createTenant`.
- `setTenantStatus` calls `syncSubscriptionFromTenantStatus` to mirror
  suspended/active/trial back into the subscription.
- `changeTenantPlan(tenantId, planId)` updates both tenant.plan and
  subscription.planId and appends a `plan.changed` audit log.
- `extend/pause/resume/cancel` mutate dates/status and append audit logs.

### Invoices (manual)

`PlatformInvoice` is mock and ILS-only. `createInvoice`, `markInvoicePaid`,
and `voidInvoice` each append an `invoice.*` audit log. Invoice numbers
follow `INV-YYYY-NNNN`.

### Audit log

`PlatformAuditLog` actions: `tenant.created`, `branch.created`,
`tenant.suspended`, `tenant.activated`, `plan.changed`,
`subscription.extended|paused|resumed|cancelled`, `invoice.created|paid|
voided`, `impersonation.demo`. `listAuditLogs({ action?, targetType?,
targetId?, limit? })` returns newest first.

### Known mock limitations

- All billing math is in-memory; refresh resets seed data.
- MRR on the overview is the sum of `monthlyPrice` across active
  subscriptions only — not real revenue.
- No invoice PDF generation, no email, no payment gateway.
- Pause/resume/cancel do not lock tenant POS access.
- Plan edits do not retroactively re-validate existing tenants.

### Backend enforcement requirements

When the backend lands, the server (not the frontend) must enforce:
- plan limits (branches, users, products)
- subscription status gating tenant POS access
- invoice issuance, dunning, and tax compliance
- audit log immutability and actor identity from auth
- atomic tenant.plan ↔ subscription.planId updates
