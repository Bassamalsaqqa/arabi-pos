
# SaaS-aware frontend conversion (mock only)

Convert the current single-store mock into a multi-tenant, multi-branch SaaS demo. No backend, no Supabase, no DB. Visual design unchanged. Existing POS workflows preserved.

## 1. Types (`src/types/index.ts`)

Extend types in place (no breaking renames):

- `TenantPlan = "trial" | "basic" | "pro"`
- `TenantStatus = "active" | "trial" | "suspended"`
- `TenantBillingMode = "manual"`
- `TenantBillingStatus = "ok" | "due" | "overdue" | "paused"`
- Extend `Tenant` with: `companyCode`, `nameAr?`, `billingMode`, `billingStatus`. Keep existing fields for admin compatibility.
- Extend `Store` with: `tenantId`, `branchType?` (e.g. "main" | "market" | "cafe").
- Extend `User` with: `tenantId`, `storeIds: ID[]` (accessible branches). Keep `storeId` as the user's default branch.
- New `AuthSession` type:
  ```ts
  interface AuthSession {
    user: User;
    tenant: Tenant;
    stores: Store[];          // accessible branches
    selectedStore: Store | null;
    abilities: string[];      // role-derived, mock
  }
  ```

## 2. Mock data (`src/services/api/mockData.ts`)

Replace single `STORE_ID`/`store` with three tenants and their branches. Existing `store` export stays as a back-compat alias pointing to the first Abu Khalaf branch (so settings UI keeps working unchanged). Existing `STORE_ID` becomes the same id.

Tenants seeded:

- **t_abu_khalaf** — companyCode `abu-khalaf`, plan `pro`, status `active`, billing `ok`
  - Stores: `s_ak_main` "Abu Khalaf — Main Branch", `s_ak_market` "Abu Khalaf — Market Branch"
  - Users: owner (`owner` → both stores), manager (`manager` → both), cashier (`cashier` → main only)
- **t_demo_cafe** — companyCode `demo-cafe`, plan `trial`, status `trial`, billing `due`
  - Stores: `s_dc_cafe` "Demo Cafe — Cafe Branch"
  - Users: owner, cashier
- **t_suspended** — companyCode `suspended-shop`, status `suspended`, billing `paused`
  - 1 store, 1 owner

Each branch gets its own scoped: categories, products (overlapping but not identical sets — e.g. Main has bakery, Market has retail-only), modifierGroups, customers, suppliers, supplierBills, cashSessions, expenses, orders. Enough rows to make isolation visible (~6-10 products per branch is fine).

Currency on all stores: `ILS`.

## 3. Store-scoping helper (`src/services/api/_utils.ts`)

Replace `getCurrentStoreId` (currently hardcoded `"store_1"`) with localStorage-backed helpers:

```ts
const KEYS = {
  tenant: "pos.currentTenantId",
  store: "pos.currentStoreId",
  user: "pos.currentUserId",
  rememberedCompany: "pos.rememberedCompanyCode",
};

getCurrentTenantId(): string | null
getCurrentStoreId(): string | null
requireCurrentStoreId(): string   // throws mock auth error if null
```

All scoped api modules (`products`, `categories`, `orders`, `expenses`, `cashSessions`, `customerDebts`, `supplierBills`, `modifiers`, `reports`) switch to `requireCurrentStoreId()` at the read/write site. No UI changes needed for those calls.

Also add a small `session.ts` helper (internal) that resolves the current `User`, `Tenant`, accessible `Store[]`, and `selectedStore` from localStorage + mockData. Used by `auth` and `store` modules.

## 4. Auth API (`src/services/api/auth.ts`)

New surface:

```ts
authApi = {
  login(companyCode, username, password, rememberCompany?) → AuthSession
  logout() → void                       // clears tenant/store/user; preserves remembered company if set
  current() → AuthSession | null
  selectStore(storeId) → AuthSession    // verifies user has access
  listMyStores() → Store[]
  rememberedCompanyCode() → string | null
}
```

Validation rules (mock):
- `companyCode` must match a tenant; tenant.status !== `"suspended"` (otherwise throw `TenantSuspendedError`).
- User must belong to that tenant and be active.
- `username`/`password` non-empty (password value not checked beyond that — demo).
- On login: persist `currentTenantId`, `currentUserId`. If user has exactly one accessible store → also set `currentStoreId`. If multiple → leave `currentStoreId` unset and let UI route to `/select-store`.

## 5. AuthProvider (`src/app/AuthProvider.tsx`)

Expose:

```ts
{ user, tenant, selectedStore, stores, loading,
  login(companyCode, username, password, rememberCompany?),
  logout(),
  selectStore(storeId),
  refreshSession() }
```

Internally holds an `AuthSession | null`. `useAuth()` keeps returning the same object shape (with new fields). Existing call sites that use `user`/`logout` keep working unchanged.

## 6. StoreProvider (`src/app/StoreProvider.tsx`)

- Subscribe to `useAuth().selectedStore` and re-fetch via `api.store.getCurrentStore()` whenever `selectedStore?.id` changes.
- Fix `useCurrency()` fallback from `"EGP"` → `"ILS"`.
- Also fix `createDefaultSettings` fallback in `src/services/api/store.ts` from `"EGP"` → `"ILS"`.
- `api.store.getCurrentStore()` becomes session-aware: resolves the currently selected store from `getCurrentStoreId()` instead of returning the singleton.

## 7. Login page (`src/features/auth/LoginPage.tsx`)

Add fields above the existing username/password:

- Company code (required, autofocus, prefilled from `authApi.rememberedCompanyCode()`)
- Remember company checkbox
- Demo credentials helper card listing: `abu-khalaf / owner`, `demo-cafe / owner`, `suspended-shop / owner` (clickable → fills the form).
- Error states: invalid company, suspended tenant (clear bilingual message), unknown user.
- After successful login:
  - 1 store → navigate to `from` (default `/pos`)
  - >1 store → navigate to `/select-store`

Translations added to both `ar` and `en` (see §10).

## 8. Branch selection page

New route `/select-store` → `src/features/auth/SelectStorePage.tsx`. Protected (must be logged in; if no session → `/login`). Lists `useAuth().stores` as cards using existing `surface-panel` and `StatusPill` primitives. Selecting calls `selectStore()` then navigates to `/pos`. If only one store exists, auto-selects and redirects.

Add the route to `src/App.tsx` alongside existing routes. `ProtectedRoute` updated so any route other than `/select-store` requires `selectedStore`; missing selected store → redirect to `/select-store`.

## 9. AppShell branch switcher (`src/app/AppShell.tsx`)

Compact switcher placed in the existing sidebar header (replaces the static store name block but keeps the same visual footprint):

- Shows: tenant name (small caps, muted), branch name (bold), tiny chevron.
- If `stores.length > 1` → button opens a `Sheet`/popover listing branches; selecting calls `selectStore()` then `queryClient.clear()` (or `invalidateQueries()`) and clears held carts (localStorage key for held carts cleared).
- If `stores.length === 1` → static label, no button affordance.
- Mobile top bar: same swap, just the branch name.

No new icons or color tokens — uses existing sidebar styles.

## 10. i18n keys

Add to `src/i18n/dictionaries.ts` (both `ar` and `en`):

```
auth.companyCode         "رمز الشركة" / "Company code"
auth.businessAccount     "الحساب التجاري" / "Business account"
auth.rememberCompany     "تذكر الشركة" / "Remember company"
auth.demoCompanies       "شركات تجريبية" / "Demo companies"
auth.tenantSuspended     "هذا الحساب التجاري موقوف. تواصل مع الدعم." / "This company account is suspended. Contact platform support."
auth.invalidCredentials  "بيانات الدخول غير صحيحة" / "Wrong company, username or password"
store.branch             "الفرع" / "Branch"
store.selectBranch       "اختر الفرع" / "Select branch"
store.switchBranch       "تبديل الفرع" / "Switch branch"
```

## 11. Query invalidation & cart on switch

In `AuthProvider.selectStore`:
- After persisting the new store, call an injected `onStoreChange` callback that the AppShell wires to `queryClient.clear()` and to clear `pos.heldCarts*` localStorage keys. Toast a small notice.

## 12. Tests (`src/test/`)

Add `saas-auth.test.ts` covering:

- `login("abu-khalaf", "owner", "password")` returns session with tenant + ≥1 store.
- `login("suspended-shop", "owner", "x")` throws `TenantSuspendedError`.
- `login("nope", "owner", "x")` throws invalid credentials.
- After login + `selectStore(s_ak_market)`, `api.products.list()` returns only products with `storeId === s_ak_market`.
- `api.auth.current()` returns `AuthSession` shape with `tenant` and `selectedStore`.
- `useCurrency`-equivalent: `createDefaultSettings({})` yields `currency.code === "ILS"`.

Existing tests (`pos-cart`, `numbers`, `supplier-bills`, `example`) must keep passing — adjust their setup to seed `currentTenantId`/`currentStoreId` in `src/test/setup.ts` so store-scoped APIs resolve.

## 13. Documentation

Create `docs/SAAS_FRONTEND_CONTEXT.md` with: SaaS decisions, login model, tenant/store/user model, the four localStorage keys, the three demo accounts, mock limitations (no real password check, no real billing, impersonation demo-only), and what the backend must enforce later (tenant isolation in every query, RLS-equivalent, suspended-tenant gate, store ACL per user, billing state machine).

## 14. Verification

Run sequentially: `npm run build`, `npm run lint`, `npm run test`. Report exact output, changed files, demo credentials, and any known limitations.

---

## Technical notes

- Back-compat: keep exported `store` and `STORE_ID` from `mockData.ts` as aliases of the first Abu Khalaf branch so the existing settings module needs no rewrite. The settings UI continues to edit "the current store" via `api.store.*`, which now resolves dynamically.
- `ProtectedRoute` gains a `requireStore` (default true) prop; `/select-store` and `/login` opt out.
- No route renames. New route added: `/select-store`.
- Visual primitives reused: `surface-panel`, `StatusPill`, `data-table`, `section-label`, existing sidebar tokens. No new colors.
- RTL preserved: all new copy uses logical utilities (`ms-*`, `pe-*`, `text-start`).
- `getCurrentStoreId` returning `null` is treated as a mock auth error inside scoped api modules; UI flows always set it before calling them (login → select-store → app).

```text
login (companyCode, user, pass)
        │
        ▼
   AuthSession ──► 1 store? ──► /pos
        │            │
        │            └──► many ──► /select-store ──► selectStore() ──► /pos
        ▼
  AppShell branch switcher ──► selectStore() ──► invalidate queries + clear carts
```
