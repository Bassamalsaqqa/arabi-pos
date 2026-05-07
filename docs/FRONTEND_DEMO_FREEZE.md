# Frontend Demo Freeze

Snapshot of the Arabi-POS frontend at the end of the demo-readiness phase.
This document marks the **freeze line** before backend planning starts.
Nothing in this app calls a real backend, real payment processor, or real
database. Everything is in-memory mock state behind `src/services/api/*`.

## Product positioning

Palestine-first, Arabic-first POS for small businesses:

- Mini-markets, kiosks, retail
- Cafés, bakeries, sandwich shops, restaurants
- Hybrid stores (retail + prepared items)

Default locale: Arabic (RTL). Default currency: ILS (₪). English/LTR is a
first-class peer.

## Supported business modes

Configured per store in **Settings → Operations**:

| Setting           | Values                                                  |
| ----------------- | ------------------------------------------------------- |
| `operatingMode`   | `retail` · `food_service` · `hybrid`                    |
| `inventoryMode`   | `simple_stock` · `recipe_ingredients` · `both`          |
| `inputMode`       | `touch_first` · `barcode_first` · `keyboard_mouse` · `hybrid` |
| `permissionMode`  | `cashier_self_service` · `manager_pin_optional`         |

## Active frontend features

- **POS register** — touch grid, barcode/SKU/manual scanner matching, modifiers, discount, hold/recall, split tender (cash/card/debt), change calc, receipt print.
- **Catalog** — products with SKU/barcode/unit/type, categories, modifier groups + options.
- **Inventory** — `trackStock` flag, low-stock thresholds, stock adjustments with reasons, movement history.
- **Orders** — list, filter, view detail, refund by **original order item id** (independent per line), void completed orders with reason.
- **Cash sessions** — open/close, opening float, expected vs counted, difference.
- **Expenses** — cash/card/transfer/other; cash expenses require an open session.
- **Supplier bills** — supplier CRUD, supplier detail drawer with totals & payment history, bill add, partial/full payment, `cashSessionId` linkage on cash payments, "Session" chip in history.
- **Customer debts** — charge/payment ledger, outstanding totals.
- **Reports** — daily totals, top products, refunds/voids/discounts, payables, debts, low stock, mock CSV/PDF/Print export.
- **Dashboard** — KPIs, session banner, recent orders, low-stock alert, **demo limitations card**.
- **Users** — mock CRUD, role assignment, permission matrix view, activate/deactivate.
- **Admin / SaaS demo** — tenant list with filters, tenant detail drawer, demo banner, mock impersonation.
- **Settings** — store profile, currency, locale, payments, receipt, roles, presets, operations, theme, sidebar.
- **i18n** — full AR/EN dictionary, RTL/LTR via `I18nProvider`, logical Tailwind utilities.

## What is mock-only — must NOT be mistaken as production

| Area                       | Reality                                                     |
| -------------------------- | ----------------------------------------------------------- |
| Persistence                | Module-level arrays + `localStorage`. Reload resets data.   |
| Auth / login               | Any credentials accepted. No tokens, no real session.       |
| Payments (cash/card/debt)  | UI flow only. No card processor, no real settlement.        |
| Barcode scanning           | Keyboard-wedge / manual entry. No camera, no scanner SDK.   |
| Recipe ingredient deduction| Placeholder text in product dialog. No deduction occurs.    |
| Reports export             | CSV/PDF/Print buttons toast "mock export only".             |
| Receipt printing           | Browser `window.print` against an 80mm `@page` stylesheet.  |
| Admin impersonation        | Opens the same demo store. No real tenant switch.           |
| SaaS billing / MRR         | Hand-written demo numbers. No Stripe, no invoices.          |
| Multi-tenancy              | Single in-memory `getCurrentStoreId()` returning `store_1`. |
| Audit log                  | Not implemented.                                            |

## Manual QA checklist

Run through this list when verifying the demo end-to-end. All must pass in
both AR and EN.

### POS

- [ ] Search by name finds product
- [ ] Search by SKU and barcode finds product (Enter adds exact match)
- [ ] Inactive products do NOT appear in POS grid
- [ ] Out-of-stock product (when `trackStock`) requires override confirm
- [ ] Modifiers add to line total; discount applies; total recomputes
- [ ] Cash tender computes change correctly
- [ ] Held tickets recall preserves modifiers and discount
- [ ] Receipt print opens with correct store, currency (₪), tax number

### Orders / refunds / voids

- [ ] Refund dialog shows original qty, already refunded, remaining per line
- [ ] Cannot over-refund a line
- [ ] Same product on two different lines refunds independently
- [ ] Status transitions to `partially_refunded` then `refunded`
- [ ] Void completed order requires reason; status becomes `voided`

### Inventory

- [ ] Adjust stock preview shows `current → after`
- [ ] Negative resulting stock disables Save
- [ ] Movement history lists adjustment with reason and timestamp
- [ ] Low-stock card on Dashboard reflects threshold

### Cash sessions / expenses

- [ ] Open session sets opening float; close shows expected/diff
- [ ] Cash expense without session blocked with red guard
- [ ] Cash expense with session stores `cashSessionId`

### Supplier bills

- [ ] Add Bill, close, reopen → form is clean
- [ ] No suppliers → BillDialog shows warning and disables Save
- [ ] Pay Bill, close, open another bill → amount/method clean
- [ ] Cash payment without session shows red guard, Save disabled
- [ ] Cash payment with session shows "Session" chip in history
- [ ] Rename supplier → bills table shows new name (snapshot fallback if deleted)
- [ ] Pay > remaining disables Save

### Catalog / products

- [ ] Add, edit, duplicate, archive, restore product
- [ ] Prepared-item card shows explicit recipe placeholder copy
- [ ] Category and modifier group filters apply

### Users / admin

- [ ] Add, edit, deactivate user
- [ ] Permission matrix renders for all roles
- [ ] Admin tenants list filters by plan/status
- [ ] Admin demo banner visible

### Cross-cutting

- [ ] Demo Limitations card visible on Dashboard, dismissible
- [ ] Toggle AR ↔ EN updates direction and labels everywhere
- [ ] Logical spacing (`ms/me/ps/pe`) flips correctly in RTL
- [ ] No console errors during a full happy-path flow

## Verification commands

Exact commands the agent / reviewer must run before claiming green:

```bash
npm run build
npm run lint
npm run test
```

Latest verification run on this freeze:

- **Build**: success (~1.7s, single chunk >500 kB warning is cosmetic).
- **Lint**: 0 errors, ~21 pre-existing warnings (mostly `react-refresh/only-export-components` in shadcn UI primitives and `I18nProvider`).
- **Tests**: 30/30 passing across `example`, `numbers`, `pos-cart`, `supplier-bills`.

## Architecture invariants (do not break)

- UI imports business data through `src/services/api` only.
- `src/services/api/mockData.ts` is the single mock source — never imported by pages/components.
- Shared contracts live in `src/types`.
- Direction centralized in `src/i18n/I18nProvider.tsx`; logical Tailwind utilities only.
- No backend, no Supabase, no DB calls anywhere in the frontend.

## Next phase

See [`BACKEND_PLANNING.md`](./BACKEND_PLANNING.md),
[`API_CONTRACT_BACKEND_DRAFT.md`](./API_CONTRACT_BACKEND_DRAFT.md),
[`DATABASE_MODEL_DRAFT.md`](./DATABASE_MODEL_DRAFT.md), and
[`IMPLEMENTATION_SEQUENCE.md`](./IMPLEMENTATION_SEQUENCE.md).
