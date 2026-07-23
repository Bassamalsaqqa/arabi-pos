# Small-Business POS Capability Audit

Last reviewed: 2026-07-23.

The workflow-first international benchmark and recommended product shape are in
`docs/POS_GLOBAL_BENCHMARK_2026-07-23.md`.

## Target Businesses

The MVP targets one- or few-terminal kiosks, sandwich shops, cafes, bakeries,
small groceries, and pizza shops. These businesses need fast checkout first,
but food preparation and stock replenishment require more than a generic sales
ledger.

## Current Capability Matrix

| Domain | Status | Current behavior |
|---|---|---|
| Authentication and stores | Implemented | Tenant/store-scoped users, fixed owner/manager/cashier roles, branch switching |
| Fast checkout | Implemented | Product grid/search/barcode entry, modifiers, quantities, fixed discount, cash/card/debt |
| Cash tender | Implemented | Tendered amount, quick amounts, change/remaining, open-session enforcement |
| Order integrity | Implemented | Server totals, price/cost snapshots, idempotency, sequential receipt number |
| Returns and voids | Implemented | Partial/full refunds, stock/debt reversal, guarded completed-order void |
| Cash sessions | Implemented | Opening float, close count, expected/variance, session-linked cash movements |
| Customers and debt | Implemented | Customer creation, debt sale requirement, debt ledger and repayments |
| Catalog | Implemented | Categories, products, SKU/barcode, cost, images, modifiers, archive/restore |
| Basic inventory | Implemented | Per-store quantity, threshold, low-stock list, append-only adjustments and sale returns |
| Expenses | Implemented | Cash/card/transfer/other with drawer linkage for cash |
| Suppliers and bills | Implemented | Supplier records, invoices, partial payments, cash-session reconciliation |
| Daily reporting | Implemented | Sales/payment/expense/refund/cost snapshots and UTF-8 CSV |
| Store appearance/settings | Implemented | Identity, language, currency, payment methods, theme/sidebar |
| Receipt settings | Partial | Browser receipt exists; settings surface remains partly placeholder and hardware is unverified |
| Held carts | Partial | Hold/resume works only in browser-scoped storage; not shared or durable server state |
| Roles | Partial | Secure fixed roles exist; custom role/permission editor is a placeholder |
| Business presets | Partial | Starter seeding exists; ongoing menu templates/publishing are limited |
| Card payments | Bookkeeping only | Records card as a method; no terminal/gateway authorization or settlement |
| Offline | Deliberately absent | Cached reads can remain visible; financial writes are blocked |
| Tax | Deliberately absent | MVP totals are tax-inclusive/tax-neutral; no tax calculation or filing |

## Priority Gaps

### P0 - Before Real Client Data

1. Rotate every exposed deployment credential and record ownership in a secure
   password manager, not Git.
2. Create a dedicated production test tenant and run the complete acceptance
   script on Hostinger MySQL: sale, refund, debt, expense, supplier payment,
   close shift, and daily reconciliation.
3. Complete backup restore and previous-package rollback drills.
4. Configure external health/TLS monitoring and an operational log-review path.
5. Validate supported tablet browsers, keyboard-wedge barcode scanners, and the
   selected 80mm receipt printer.
6. Confirm receipt contents/settings and legally required local invoice fields
   with an accountant before representing receipts as tax invoices.

### P1 - Core Small-Business Product

1. **Server-persisted held orders.** A cashier must resume an order after a
   browser/device restart and, when permitted, from another terminal.
2. **Inventory counts.** Add count sessions, scanned/manual counted quantity,
   variance review, approval, and ledger-backed reconciliation.
3. **Purchase orders and receiving.** Supplier bills do not model ordered,
   partially received, rejected/damaged, backordered, or incoming stock.
4. **Ingredient recipes and waste.** Pizza/sandwich sales should consume dough,
   cheese, meat, sauces, and packaging; record waste/spoilage and recipe cost.
5. **Variants and sizes.** Product modifiers change price but do not provide
   variant-specific SKU/barcode/cost/stock for small/large pizza or drink sizes.
6. **Kitchen workflow.** Add order type, kitchen ticket/KDS queue, preparation
   status, kitchen names, item notes, and modifier instructions such as no,
   extra, or on-side.
7. **Reporting periods.** Add date-range sales, product/category mix, gross
   margin, inventory valuation/movement, cashier/shift, payment, debt aging,
   expense, and supplier reports with export.
8. **Cash controls.** Add explicit pay-in, pay-out, safe drop, and manager
   approval/audit flows beyond expense-only cash movement.
9. **Discount controls.** Add percentage and line-level discounts, reason codes,
   limits, manager authorization, and reporting.
10. **Customer maintenance.** Add edit/archive, phone search, statements, aging,
    credit limits, and payment receipts.
11. **Bulk catalog tools.** CSV import/export, barcode-label printing, bulk
    price/cost changes, and duplicate/conflict review.
12. **Cross-store stock.** Add transfers with sent/received states if clients
    operate more than one stocked branch.

### P2 - Restaurant And Growth Options

- Dine-in tables, takeaway/delivery order types, split/merge bills, tips, and
  service charges.
- Combo/meals, scheduled menus, sold-out toggles, open-price items, and weighted
  products.
- Expiry/batch tracking for perishable retail goods.
- Employee clock-in/out and labor reporting.
- Loyalty, gift cards, promotions, customer-facing display, online ordering,
  delivery integrations, and payment-terminal integration.
- Multi-currency conversion, formal tax engine, e-invoicing, or accounting
  integrations only after jurisdiction-specific requirements are defined.

## Recommended Sequence

1. Close P0 operational gates and pilot one store using existing capabilities.
2. Build server-held orders, inventory counts, and date-range reports as the
   universal retail/kiosk foundation.
3. Build purchase-order receiving and stock transfers for inventory-heavy shops.
4. Build recipes/waste and kitchen tickets/status for pizza, sandwich, cafe,
   and bakery clients.
5. Add advanced commercial features only from measured pilot demand.

## External Benchmarks

- Square's official catalog/inventory documentation includes modifiers,
  variants, stock counts, barcode labels, transfers, purchase orders, and
  ingredient/recipe inventory:
  https://squareup.com/help/us/en/topic/items-and-inventory
- Shopify documents partial purchase-order receiving, rejected/damaged stock,
  backorders, scanner receiving, stock counts, and transfers:
  https://help.shopify.com/en/manual/products/inventory/purchase-orders/receiving-inventory
- Toast documents restaurant modifier instructions and separate POS/kitchen
  item naming, reinforcing the need for kitchen-specific order communication:
  https://support.toasttab.com/en/article/Pre-Modifiers-1493068611745

These are capability benchmarks, not requirements to copy their product scope.
