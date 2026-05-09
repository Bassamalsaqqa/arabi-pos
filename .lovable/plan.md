# Plan: SaaS Admin Control Panel

Upgrade the single-page admin dashboard into a proper admin shell with five sub-routes, and add mock subscription / invoice / audit-log domains around the existing tenant lifecycle. Frontend + mock only.

## 1. Types (`src/types/index.ts`)

Add (alongside existing `Tenant`):

- `PlanDefinition` — `id, code: TenantPlan, name, nameAr, monthlyPrice, yearlyPrice, currency: "ILS", maxBranches, maxUsers, maxProducts?, features: string[], active, sortOrder`
- `SubscriptionStatus = "trialing" | "active" | "past_due" | "suspended" | "cancelled" | "expired"`
- `Subscription` — fields per spec (tenantId, planId, status, dates, billingStatus, manualNote)
- `PlatformInvoiceStatus = "draft" | "issued" | "paid" | "overdue" | "void"`
- `PlatformInvoice` — fields per spec (currency default `"ILS"`)
- `PlatformAuditAction` union (`tenant.created | branch.created | tenant.suspended | tenant.activated | plan.changed | subscription.extended | subscription.paused | subscription.resumed | subscription.cancelled | invoice.created | invoice.paid | invoice.voided | impersonation.demo`)
- `PlatformAuditLog` — `id, actorAdminId, action, targetType, targetId, message, createdAt`

## 2. Mock data + API

- `src/services/api/mockData.ts`: add in-memory arrays `planDefinitions`, `subscriptions`, `platformInvoices`, `auditLogs` plus seed helpers. Seed one subscription per existing tenant (status derived from `tenant.status`/`plan`) and 1–2 sample issued/paid invoices per tenant. Default currency `ILS`. Stays the only place mock data lives.
- New module `src/services/api/platformBilling.ts` exposing all plan / subscription / invoice / audit methods listed in the spec, plus an internal `audit(action, …)` helper. Re-exported through `src/services/api/index.ts` as `api.platform`.
- Extend `src/services/api/admin.ts`:
  - On `createTenant` → also call `platformBilling.createInitialSubscription(tenantId, plan)`; append `tenant.created` audit log.
  - On `createTenantStore` → audit `branch.created`.
  - On `setTenantStatus`/`updateTenant` plan/status changes → call `platformBilling.changeTenantPlan` or status sync, append matching audit logs.
- Mark-paid / void / extend / pause / resume / cancel all mutate in-memory and append audit entries. Suspending a tenant flips the subscription to `suspended`; resuming returns it to `active`/`trialing` based on date fields.

## 3. Admin shell + routing (`src/App.tsx`, `src/features/admin/`)

- New `AdminShell` component: renders the existing dark top bar plus a horizontal sub-nav with links to Overview / Tenants / Plans / Subscriptions / Invoices / Audit. Active link uses `NavLink`. Reuses current visual tokens (no redesign).
- Routes (all wrapped in `AdminProtectedRoute`):
  - `/admin` → `AdminOverviewPage` (new dashboard described in §4)
  - `/admin/tenants` → `AdminTenantsPage` (existing tenant table + lifecycle UI moved out of `AdminDashboardPage`)
  - `/admin/plans` → `AdminPlansPage`
  - `/admin/subscriptions` → `AdminSubscriptionsPage`
  - `/admin/invoices` → `AdminInvoicesPage`
  - `/admin/audit` → `AdminAuditPage`
- `AdminDashboardPage.tsx` is split: keep file as thin wrapper or delete and replace with `AdminOverviewPage`. Tenant table/sheet logic moves into `AdminTenantsPage` (no behavioral change). Tenant detail sheet gets new Subscription / Invoices / Audit sections that read from `api.platform`.

## 4. Page contents (mock-only, current visual language)

- **Overview**: stat cards (total tenants, active subs, trialing, past-due/overdue, MRR mock = sum of plan monthly prices for active subs in ILS, invoices due count). Two side panels: recent tenants (last 5) and recent audit logs (last 10). Quick-link buttons to other admin routes. Reuses `StatCard`, `StatusPill`, `FilterBar`.
- **Plans**: card grid for `trial/basic/pro` with prices, limits, features, active toggle. Edit dialog (Sheet) updates plan via `api.platform.updatePlan`. Mock-only banner.
- **Subscriptions**: filterable table (status, plan). Row actions: change plan, extend period (date picker → `extendSubscription`), pause/resume, cancel. Subscription dates rendered using existing `formatDate`.
- **Invoices**: filterable table by status. "Create manual invoice" sheet (tenant + subscription select, period range, amount, due date, currency = ILS default, note). Row actions: mark paid (date + method + note), void. Invoice number auto-generated `INV-YYYY-####`.
- **Audit**: chronological list/table of `PlatformAuditLog` entries with timestamp, action label, target name (tenant/branch/invoice resolved by id), message. Filter by action.

## 5. i18n (`src/i18n/dictionaries.ts`)

Add Arabic + English keys for all new labels: `admin.nav.*`, `admin.plans.*`, `admin.subscriptions.*`, `admin.subscription.status.*`, `admin.invoices.*`, `admin.invoice.status.*`, `admin.audit.*`, `admin.audit.action.*`, plus shared labels (trial ends, current period, renewal date, extend, change plan, mark paid, void, manual invoice). Keep ILS formatting via existing `formatMoney`.

## 6. Tests (`src/test/`)

New `src/test/platform-billing.test.ts` covering:

- `createTenant` creates a `Subscription` + `tenant.created` audit log
- `changeTenantPlan` updates `tenant.plan` and `subscription.planId` and audits `plan.changed`
- `setTenantStatus("suspended")` flips subscription to `suspended` and audits `tenant.suspended`
- `createInvoice` then `markInvoicePaid` updates status/`paidAt` and audits `invoice.paid`
- `voidInvoice` sets status `void` and audits `invoice.voided`
- `getInvoicesForTenant` filters correctly
- audit log appended for tenant creation, plan change, invoice payment

Existing `admin-tenants.test.ts` / `saas.test.ts` updated only where signatures changed; no behavior regressions.

## 7. Docs

Update `docs/SAAS_FRONTEND_CONTEXT.md`:

- New admin routes list
- Plan management model (mock plan editor, ILS, monthly/yearly)
- Subscription date semantics (`startsAt`, `currentPeriodStart/End`, `trialEndsAt`, `renewsAt`, `graceEndsAt`)
- Manual invoice model (`INV-YYYY-####`, statuses, mark-paid/void)
- Audit log model and which actions are recorded
- Known mock limitations (in-memory only, no email, no payments, manual MRR, impersonation demo-only)
- Backend enforcement notes (what server must own: invoice numbering, period rollover, grace logic, audit immutability)

## 8. Verification

Run `npm run build`, `npm run lint`, `npm run test`. Report exact output, list of new/changed files, the new admin routes, and any honest limitations.

## Constraints respected

- No backend / Supabase / DB.
- No POS workflow or visual redesign changes.
- All admin data flows through `src/services/api/admin.ts` and the new `src/services/api/platformBilling.ts`; UI never imports `mockData`.
- RTL/LTR handled by existing `I18nProvider` and logical Tailwind utilities.

```text
/admin
  ├── overview   (stats + recent activity)
  ├── tenants    (existing table + lifecycle)
  ├── plans      (trial / basic / pro editor)
  ├── subscriptions (status + period actions)
  ├── invoices   (manual ILS invoices)
  └── audit      (platform action log)
```
