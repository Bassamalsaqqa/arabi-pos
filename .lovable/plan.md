# SaaS Admin Tenant Lifecycle UI

Frontend-only mock. No backend, no Supabase, no DB. No visual redesign. Build/lint/tests must stay green. UI must keep using `src/services/api/*` (no direct `mockData` imports outside the api layer).

## 1. Mock API surface — `src/services/api/admin.ts`

Add these methods (mutating the centralized `mockData` arrays via the api module — UI never imports `mockData`):

- `createTenant(payload)` → returns `{ tenant, store, owner }`
  - Required: `name`, `companyCode`, `ownerName`, `ownerUsername`, initial branch `name`.
  - `companyCode` normalized to lowercase; rejects duplicates with `DuplicateCompanyCodeError`.
  - Creates: tenant (defaults `billingMode: "manual"`, `monthlyRevenue: 0`, `storesCount: 1`, `usersCount: 1`), one initial store via internal `makeStore`-style builder (currency `ILS`, locale `ar`), one owner user with `role: "owner"`, `username` from payload, `storeIds: [newStoreId]`, `active: true`.
- `updateTenant(id, patch)` → patch `name`, `nameAr`, `plan`, `status`, `billingStatus`, `city`, `ownerName`, `ownerEmail`. Keeps existing `setTenantStatus` working.
- `createTenantStore(tenantId, payload)` → adds a `Store` (branchType, businessType, address, phone, currency `ILS`, default settings/sidebar/theme). Bumps `tenant.storesCount`. Grants tenant owner access (`storeIds.push(newId)`) and any user with `role === "manager"`.
- `listTenantStores(tenantId)` → returns only stores for that tenant.
- `listTenantUsers(tenantId)` → for users count + showing in detail.
- `getTenantDetails(id)` → tenant + counts (`branches`, `users`, `monthlyRevenue`) + plan limit info.

To avoid UI importing `mockData`, expose seed/builder helpers inside `mockData.ts` (e.g. export `makeStore`, `makeSettings`) and call them from `admin.ts`. Use existing `uid()` from `_utils`.

Plan limits constant in `admin.ts`:
```
trial: { branches: 1, users: 3 }
basic: { branches: 1, users: 5 }
pro:   { branches: 3, users: 20 }
```
Expose `getPlanLimits(plan)` and `getTenantUsage(tenantId)`. No hard enforcement — UI shows a warning badge when usage exceeds limits.

Errors: export `DuplicateCompanyCodeError`, `ValidationError` (empty required fields).

## 2. Admin UI — `src/features/admin/AdminDashboardPage.tsx`

Keep current layout, top bar, stat cards, filter bar, and table. Additions:

- **Toolbar button**: "Create Company" opens a `Sheet` with a creation form.
- **Plan-limit warning badge** next to plan in table when usage exceeds limits (use existing `StatusPill` with `warning` tone).
- **Tenant detail Sheet** expanded:
  - Show: company code (LTR), plan, status, billing status (StatusPill), branches count, users count, monthly revenue (mock), manual billing note, demo-only impersonation notice (already there).
  - "Edit Company" button → opens edit form (same Sheet swap or a sub-section with form fields).
  - **Branches list**: table inside the Sheet listing tenant stores via `api.admin.listTenantStores(detail.id)`. Columns: name (with Arabic), branch type, address. "Add Branch" button → small inline form/Sheet.

Split into focused components inside `src/features/admin/components/`:
- `CreateTenantSheet.tsx`
- `EditTenantSheet.tsx`
- `TenantDetailSheet.tsx` (refactor of inline Sheet content)
- `TenantBranchesList.tsx` + `AddBranchDialog.tsx`
- `PlanLimitBadge.tsx`

All forms use existing shadcn primitives (`Input`, `Select`, `Label`, `Button`). RTL-safe Tailwind utilities (`ms/me/ps/pe`).

## 3. Auth interaction

No change to `auth.ts` API. Newly created tenants are immediately mock-loginable because `authApi.login` reads from the same `tenants/users/stores` arrays. Verified via test.

## 4. i18n — `src/i18n/dictionaries.ts`

Add Arabic + English keys:
- `admin.createCompany`, `admin.editCompany`, `admin.companyCode`, `admin.companyName`, `admin.companyNameAr`, `admin.ownerUsername`, `admin.ownerName`, `admin.ownerEmail`, `admin.initialBranch`, `admin.addBranch`, `admin.branches`, `admin.branchName`, `admin.branchNameAr`, `admin.branchType`, `admin.businessType`, `admin.address`, `admin.phone`, `admin.billingStatus`, `admin.billingStatus.{ok,due,overdue,paused}`, `admin.manualBilling`, `admin.planLimits`, `admin.planLimitsExceeded`, `admin.tenantCreated`, `admin.tenantUpdated`, `admin.companyCodeExists`, `admin.loginAvailable`, `admin.branchType.{main,market,cafe,warehouse,other}`, `admin.required`.

No hardcoded English strings inside components except literal codes/usernames (LTR with `dir="ltr"`).

## 5. Tests — `src/test/admin-tenants.test.ts`

Cover:
1. `createTenant` returns tenant + store + owner; tenant `storesCount === 1`, `usersCount === 1`.
2. Duplicate `companyCode` throws `DuplicateCompanyCodeError`.
3. Newly created active tenant: `authApi.login(code, owner, "x")` succeeds.
4. Newly created suspended tenant: login throws `TenantSuspendedError`.
5. `createTenantStore` adds store under tenant; `tenant.storesCount` incremented; owner gains access (`storeIds` updated).
6. `listTenantStores(tenantId)` returns only stores for that tenant (no leakage from other tenants).

Use existing test setup (`vitest`, `localStorage` shim).

## 6. Docs — `docs/SAAS_FRONTEND_CONTEXT.md`

Append sections:
- **Admin-created tenant flow** — fields, defaults, immediate login.
- **Mock password behavior** — admin sets username only; password remains any non-empty string at login time.
- **Plan limits** — table with values, warning-only enforcement.
- **Branch creation behavior** — owner auto-granted access, defaults (currency ILS, locale ar).
- **Known limitations** — limits not enforced at creation, owner is the only user auto-created, branch type purely cosmetic, no email validation.

## 7. Verification

Run exactly:
- `npm run build`
- `npm run lint`
- `npm run test`

Return changed files, demo steps:
1. `/admin/login` → any creds.
2. Click "Create Company", fill (e.g. `companyCode: my-shop`, owner `owner`, branch `Main`), submit.
3. Logout → `/login` → company `my-shop`, user `owner`, password `anything` → enters POS.

## Non-goals

- No edits to POS pages, no changes to `auth.ts` signatures, no schema changes outside additive `admin.ts` methods, no new routes.
