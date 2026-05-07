
# Visual QA & Consistency Cleanup

This is a tightening pass on top of Visual Pass 1 + 2. No new components, no new tokens, no workflow or API changes. Tests stay green.

## 1. Settings page (`src/features/settings/SettingsPage.tsx` + `components/SettingsSection.tsx`)
- Wrap each section with `surface-panel` + `section-label` eyebrow consistent with Dashboard groups.
- Operating-mode tiles, theme/receipt/sidebar preview swatches: use `interactive-card` / `interactive-card-selected` instead of ad-hoc ring/border classes.
- Replace any inline `bg-gradient-primary` save buttons here with default primary `Button`.
- Group form controls so Arabic labels have consistent `gap-2` and use logical `ms-/me-` spacing where physical ones exist.
- Keep all settings keys, structure, and persistence calls untouched.

## 2. Reports page (`src/features/reports/ReportsPage.tsx`)
- Wrap each report block in `surface-panel` with `section-label` headers (visual parity with Dashboard).
- All money values rendered through `<Money/>`; totals rows use `money-pill`.
- Any status/tone (e.g. payment method, top product highlight) routed through `<StatusPill tone=…>`.
- Export buttons: `variant="outline"` + `pos-action-secondary` style — quiet secondary actions, no gradient.
- No chart libraries added.

## 3. Admin Dashboard (`src/features/admin/AdminDashboardPage.tsx`)
- Replace custom plan/status badges (free/pro/enterprise, active/suspended/trial) with `<StatusPill tone=…>`.
  - plan: free=neutral, pro=info, enterprise=primary
  - status: active=success, trial=warning, suspended=danger
- Tenant filter row → `FilterBar` (search + selects) inside `surface-panel`.
- Tenant table → `data-table` class; tenant detail drawer (if rendered inline) gets `surface-panel` body and consistent header/footer spacing.
- Demo behavior, mock data, and routing untouched.

## 4. Dialog & sheet consistency
Files: `ProductDialog`, `AdjustStockDialog`, `HistoryDialog` (in `ProductsPage`), `SupplierDialog`, `BillDialog`, `PayDialog` (in `SupplierBillsPage`), `UserDialog`, `RefundDialog`, `ReceiptDialog`, `OpenSessionDialog`, `HeldCartsDialog`, `ModifierDialog`, `BarcodeScanDialog`, customer debt dialogs, modifiers/categories dialogs, expenses dialog, admin tenant drawer.

Visual-only normalization:
- `DialogHeader`: title + optional muted description; consistent `space-y-1`.
- Body: `space-y-4`, logical spacing utilities (`ms/me`).
- `DialogFooter`: right/end-aligned, `gap-2`, top border via `border-t pt-4 mt-2` and `bg-muted/30 -mx-6 -mb-6 px-6 py-4 rounded-b-lg` for a muted footer surface.
- Button hierarchy: primary action = default Button (no gradient inside dialogs), Cancel = `variant="outline"`, destructive = `variant="destructive"` or `ghost text-destructive` for icon.
- Remove `bg-gradient-primary` from `ModifierDialog`, `ReceiptDialog`, `HeldCartsDialog`, `OpenSessionDialog` confirm buttons.

## 5. Empty `className=""` removals
Strip the no-op `className=""` from these confirmed locations:
- `UsersPage.tsx:175`
- `ExpensesPage.tsx:154`
- `ProductsPage.tsx:400, 481`
- `CashSessionsPage.tsx:76, 190`
- `CustomerDebtsPage.tsx:83, 135, 161`
- `SupplierBillsPage.tsx:193, 352, 408`
- `CategoriesPage.tsx:112`
- `ModifiersPage.tsx:121, 144`

## 6. Gradient audit — keep `bg-gradient-primary` only in:
- `AppShell.tsx` quick POS FAB (line 218) ✓ keep
- POS `CartPanel` Complete Sale ✓ keep
- `LoginPage.tsx` brand panel + brand mark + submit ✓ keep (marketing/brand surface)
Remove from:
- `AppShell.tsx:246` "Open POS" header button → `pos-action-secondary` or default primary
- `ModifierDialog.tsx:96`, `ReceiptDialog.tsx:43`, `HeldCartsDialog.tsx:120`, `OpenSessionDialog.tsx:89` → default primary

## 7. Status state audit
Sweep these for any remaining ad-hoc `Badge`/colored span and replace with `StatusPill`:
- session open/closed, payment method (cash/card/debt/transfer), bill paid/partial/unpaid/overdue, order completed/refunded/voided, stock in/low/out/not-tracked, user active/inactive, admin plan/status.
Targets most likely to still have raw badges: `CashSessionsPage`, `OrdersPage` payment column, `ReportsPage`, `AdminDashboardPage`. (POS internal pills already done.)

## 8. RTL / LTR sanity
- Pills/buttons get `whitespace-nowrap` + adequate `px-2.5` so Arabic labels are not cramped.
- Confirm money/SKU/barcode/phone wrappers use `dir="ltr"` + `unicode-bidi: isolate` (Money already does; verify SKU/barcode/phone cells in Products & Users — add `.num` class where missing).
- Audit for stray `ml-/mr-/pl-/pr-/text-left/right` in app-owned files touched in this pass; convert to logical equivalents.
- Keep `rtl:` icon mirroring only on directional chevrons/arrows.

## 9. Verification
```
npm run build
npm run lint
npm run test
```
Expected: build succeeds, 0 lint errors (existing UI primitive warnings preserved), 30/30 tests pass.

## What will NOT change
- Page structures, routes, data flow, mock services, types, i18n keys.
- POS visual language (already accepted in Pass 1).
- Any backend / Supabase / DB work.
- LoginPage brand gradient (intentional marketing surface).
- `.lovable/plan.md` updated only with a short note for this pass.

## Deliverable
Changed files list, table of inconsistencies → fixes, exact `build/lint/test` output, and any visual issues intentionally deferred (e.g. dialogs that already match the system).
