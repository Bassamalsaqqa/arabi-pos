
# P0 Wiring & Refund Correctness Plan

Frontend/mock only. No backend, no Supabase. All data via `src/services/api/*`. Arabic-first RTL preserved with logical Tailwind utilities.

## 1. Refund correctness (the real fix)

`src/services/api/orders.ts` currently keys `alreadyRefunded` by `productId`, so two cart lines for the same product (different modifiers) share refund quotas. Fix:

- Extend `OrderItem` with optional `refundOfOrderItemId?: ID` (for refund line traceability). Original lines stay untouched.
- In `refund()`: build `alreadyRefunded: Record<string, number>` keyed by **original order item id**, by summing `refundOfOrderItemId` across prior refund orders of this original.
- For each `RefundLineInput`, look up the original `OrderItem` by `id`, compute remaining = `orig.quantity - already[orig.id]`, clamp, and stamp the new refund line with `refundOfOrderItemId: orig.id`.
- Recompute original `status` by summing refunded qty per original line id (not per product). Persist `refundReason` before returning.
- Tests: extend `src/test/pos-cart.test.ts` (or new `src/test/orders-refund.test.ts`) with a scenario: same product, two cart lines (A: no modifier, B: extra-shot modifier). Refund all of A, confirm B is still fully refundable; refund B, confirm correct totals/status.

## 2. RefundDialog UX

`src/features/pos/components/RefundDialog.tsx`:
- Compute `alreadyRefunded` per original line id from `api.orders.list` (filter `refundOfOrderId === order.id`) or accept it via prop from `OrdersPage`.
- For each row show: original qty, already refunded, remaining refundable, modifier summary.
- Cap +/- and input to `remaining`.
- Add a `reason` `<Textarea>` (optional but encouraged); pass into `onSubmit` as `reason`.

## 3. Products page (`src/features/products/ProductsPage.tsx`)

Form (add/edit dialog):
- Fields: name, price, cost, category, **sku, barcode, productType (retail/prepared/service), unit (piece/box/kg/liter), trackStock toggle, stockQty, lowStockThreshold, active**.
- When `productType === 'prepared_item'` and store `inventoryMode` is `recipe_ingredients`/`both`, render a placeholder "Recipe (mock)" section listing rows from `recipe[]` with add/remove (no calculations).

Table:
- Columns: name, sku/barcode, type, unit, price, stock badge (`not tracked` / `in stock` / `low` / `out`), active chip.
- Filters bar: category select, active filter (all/active/inactive), low-stock-only switch — pass through to `productsApi.list`.
- Actions per row: Edit, Duplicate (`productsApi.duplicate`), Archive/Restore (`archive`/`restore` instead of delete), Adjust Stock (opens dialog: delta number, reason select restock/correction/damage/waste/return, note → `productsApi.adjustStock`), History (drawer/sheet listing `productsApi.movements(id)`).

## 4. POS scanner & search wiring

- `ProductGrid` search already filters in-memory by name; extend to also match `sku` / `barcode`. Keep API list parameter `search` flowing in `PosPage`.
- On `Enter` in search: call `productsApi.findByCode(value)`. If match: if product has required modifier groups, open `ModifierDialog`; else add to cart directly and clear input. If no match, `toast.error(t("pos.scan.notFound"))`.
- `BarcodeScanDialog` "manual entry" submit: same `findByCode` path; show inline error if not found.
- Tile state: when `product.trackStock && (stockQty ?? 0) <= 0`, render disabled tile with "out of stock" overlay; clicking opens a small confirm "Override and add anyway?" toast/dialog.
- Camera section keeps explicit "demo only — no real scanning" copy.

## 5. Orders page void

`src/features/orders/OrdersPage.tsx`:
- For rows where `status === 'completed'` and not `refundOfOrderId`, expose **Void** action (in row menu).
- Reason `<Textarea>` inside `AlertDialog` confirm; call `api.orders.voidCompleted({ orderId, reason })`.
- Hide Void on refunds, refunded, partially_refunded, voided, held.
- Show status badge for `voided` plus `voidReason` and `voidedAt` in row detail.

## 6. Expenses MVP

`src/features/expenses/ExpensesPage.tsx` and `src/services/api/expenses.ts`:
- Dialog adds `paymentMethod` select (cash/card/transfer/other).
- If cash: read open session via `api.cashSessions.current()` (existing). If none open, disable submit and show inline warning. On create, attach `cashSessionId`.
- List columns include payment method; cash rows show small "Session #…" chip.
- Replace destructive "delete" with "Void" wording (still archive in mock).

## 7. Supplier bills MVP

`src/features/supplier-bills/SupplierBillsPage.tsx`:
- Tabs/sections: **Suppliers** (create/edit name, phone, note via `api.supplierBills` — extend with supplier CRUD if needed) and **Bills**.
- Bill create: supplier select, invoice number, total, due date, note.
- Payment dialog: amount, method (cash/card/transfer), note. Cash requires open session + warning when missing.
- Status chip: paid/partial/unpaid; if `dueDate` past and not paid → "overdue" chip in destructive tone.
- Supplier row click opens a sheet/drawer with bill history & total payable.

## 8. Users page MVP

`src/features/users/UsersPage.tsx`:
- Replace placeholder. Table of users from `api.users` (or extend) with name, username, role, active.
- Create/edit dialog: name, username, role select (owner/manager/cashier), active toggle.
- Deactivate action toggles `active`.
- Top banner card: "Cashier self-service is active. Manager PIN can be enabled in Settings → Operations." No PIN enforcement.
- Permission matrix: static read-only table (rows: POS, Refunds, Void, Cash sessions, Products, Reports, Settings; columns: owner/manager/cashier with check/dot icons).

## 9. Admin/SaaS demo polish

`src/features/admin/AdminDashboardPage.tsx`:
- Add filter row: plan (all/trial/basic/pro), status (all/active/suspended/trial), search.
- Tenant row → opens **Sheet** detail drawer (owner, plan, stores/users count, monthlyRevenue, createdAt).
- Drawer button "Open store / impersonate (demo)" → toast "Demo mode — no real billing".
- Banner across top: "Demo data only. No real billing or provisioning."

## 10. Dashboard & Reports

- `DashboardPage`: add **Low stock alert** card listing `api.products.lowStock()` (top 5, with link to Products page filtered).
- `ReportsPage`: add cards/sections:
  - Refunds total (count + amount, sum of refund orders)
  - Voids total
  - Discounts total
  - Expenses total
  - Supplier payables (sum of `remainingAmount`)
  - Customer debts (sum of `totalDebt`)
  - Low-stock count
- Add three buttons (CSV / PDF / Print) → all toast `"Mock export only"`.

## 11. i18n

Add AR/EN keys for all new labels in `src/i18n/dictionaries.ts` (refund reason/remaining, stock badges, archive/restore, void reason, demo banner, mock export, permission matrix, etc.).

## 12. Verification

Run at the end:
- `npm run build`
- `npm run lint`
- `npm run test`

Report exact output and any failures honestly.

## Out of scope

No real PDF, no camera, no PIN enforcement, no real auth, no Supabase, no architecture rewrite.
