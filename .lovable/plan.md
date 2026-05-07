# Demo-readiness hardening pass

Frontend/mock only. No backend, no Supabase, no DB. All data via `src/services/api`.

## 1. BillDialog reset (`src/features/supplier-bills/SupplierBillsPage.tsx`)

Add `useEffect([open, suppliers])` that, when `open === true`:
- `supplierId = supplierId || suppliers[0]?.id || ""`
- `invoiceNumber = ""`, `totalAmount = 0`, `dueDate = ""`

If `suppliers.length === 0`: render an inline warning row inside the dialog ("Add a supplier first") and disable Save.

## 2. PayDialog reset

Add `useEffect([bill?.id, sessionOpen])`:
- on bill open: `amount = 0`, `method = sessionOpen ? "cash" : "transfer"`

Disable Save when `amount <= 0 || amount > bill.remainingAmount || cashBlocked`. Keep existing red cash-without-session guard.

## 3. Supplier rename consistency (Option A)

In SupplierBillsPage main bills table and SupplierDetailDrawer, derive display name as `suppliers.find(s => s.id === bill.supplierId)?.name ?? bill.supplierName`. Snapshot `supplierName` stays for historical fallback.

## 4. Cash session linkage on bill payments

- `src/types/index.ts`: add `cashSessionId?: ID` to `SupplierBillPayment`.
- `src/services/api/supplierBills.ts`: `pay()` accepts optional `cashSessionId`; persisted on the payment record.
- `SupplierBillsPage`: when submitting PayDialog with `method === "cash"`, pass `session?.id`.
- `SupplierDetailDrawer`: bill row expands to list payments; cash payments with `cashSessionId` show a small "session" chip (i18n key `bills.payment.session`).

## 5. Recipe placeholder copy (`src/features/products/ProductsPage.tsx`)

Replace existing prepared_item recipe placeholder text with explicit copy (and AR equivalent in `src/i18n/dictionaries.ts`):
- EN: "Recipe ingredients are planned for inventory phase. No automatic deduction yet."
- AR: "مكونات الوصفة مخططة لمرحلة المخزون. لا يوجد خصم تلقائي بعد."

No editor built.

## 6. Demo Limitations card

New small component `src/components/DemoLimitationsCard.tsx`. Render in `DashboardPage` (top section, collapsible/dismissible per session via local state — not persisted). Bullet list (i18n keyed):
- Mock data resets on reload
- Payments are not real
- Barcode scanning is keyboard/manual demo
- Recipe deduction is not active
- Admin impersonation is demo-only

## 7. Smoke tests (`src/test/`)

Add `supplier-bills.test.ts`:
- `pay()` with `cashSessionId` stores it on the payment
- `updateSupplier()` mutates name; `listBillsBySupplier()` still resolves by id
- `pay()` recalc transitions: unpaid → partial → paid

Existing 27 tests must remain green.

## 8. Manual QA notes (reported in final answer)

Add Bill open/close/reopen, Pay across bills, supplier rename reflection, cash payment session chip, recipe copy, demo card visible, AR/EN labels.

## 9. Verification

Run `npm run build`, `npm run lint`, `npm run test`. Report exact output and any failures.

## Technical notes

- No new mockData fields beyond `cashSessionId` on payments.
- No UI imports from `mockData`.
- Logical Tailwind utilities only (`ms`/`me`/`text-start`/`text-end`).
- I18n keys added in both `ar` and `en` blocks of `dictionaries.ts`.

## Out of scope

- Real recipe editor / ingredient deduction
- Real barcode scanner
- Backend, Supabase, DB
- New admin or reports features
