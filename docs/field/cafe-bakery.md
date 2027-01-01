# Café and bakery close

[CafeBakeryTest](../../backend/tests/Feature/CafeBakeryTest.php) covers the two original closeouts and two additional recovery cases. Each synthetic shop started with a zero float on 12 March 2026. All amounts are ILS, with no tax or fees. Reopened receipts, stored costs, daily and range reports, the product CSV and closed drawers matched these fixed expectations. Both cash differences were 0.00.

| Shop | Cash sale | Refund | Net sales and drawer | Cost retained | Gross margin | Closing stock |
|---|---:|---:|---:|---:|---:|---|
| Ramallah café · سحلب | 3 × 7.50 = 22.50 | 7.50 | 15.00 | 6.75 | 8.25 | Untracked, zero movements |
| Nablus bakery · كعك | 6 × 3.50 = 21.00 | 3.50 | 17.50 | 6.25 | 11.25 | 10 pieces worth 12.50 |

**Café.** The prepared drink cost 2.25 per cup. Refunding one with `no_restock` retained all three cups’ cost. A manual restock was rejected. The catalog accepts recipe metadata, but checkout uses the entered unit cost and provides no automatic ingredient deduction.

**Bakery.** Internal SKU `KAAK-01` resolved without a barcode. Posting 18 finished pieces at a catalog cost of 1.25 via `restock` and replaying the same key produced one movement, no purchase receipt and no bill. History showed 18 → 12 after sale → 13 after returning one to stock → 12 after `damage` → 10 after `waste`. The Arabic notes distinguished breakage from expiry. History linked the sale and refund to their receipts and showed each change, balance, branch, unit and actor. Movement costs were checked in storage.

Damage of 1.25 and expiry recorded as waste of 2.50 reduced inventory. Neither posted a cash expense. Gross margin and the legacy estimate stay at 11.25. Net inventory losses are 3.75. The estimate after losses and expenses is 7.50. A [separate browser case](../../e2e/inventory-profit.spec.ts) uses five sold pieces to match the net quantity, then adds a 2.00 expense for a final 5.50.

صافي خسائر المخزون ٣٫٧٥ ₪، منها ١٫٢٥ ₪ تلف و٢٫٥٠ ₪ بضاعة منتهية الصلاحية. يبقى من مجمل الربح ٧٫٥٠ ₪. لا تسجّل الخسارة نفسها كمصروف مرة أخرى.

**Corrected API reporting discrepancy.** At `474d7dbf`, we repeated the café quote and refund with `restock` on the untracked cup. The [till](../../src/features/pos/components/RefundDialog.tsx#L80) excludes that choice. In a separate API check Laravel accepted it, [skipped stock](../../backend/app/Support/ReturnStock.php#L34) and [recovered cost](../../backend/app/Support/ReportingService.php#L16). Cash stayed at 15.00 while daily margin rose to 10.50, overstating it by 2.25. Both new tests reproduced that discrepancy. Reports now retain the cost of all three cups, including when the tracking flag is missing and the original sale has no stock movement. A legacy bakery sale with a matching movement still recovers one unit of cost. The fix leaves quote IDs, terminal reservations, posted receipts, payments and stock history unchanged. Recomputed margins can change on affected historical returns.

| Observed live | Automated fixture | Real hardware | Outside this run | Unsupported in these flows |
|---|---|---|---|---|
| None | In-process Laravel HTTP, SQLite in memory, synthetic owner and cash | None | Browser, label printing, physical scans, MySQL concurrency | Recipe depletion, production orders, lot tracking and automatic expiry |

Reproduce from `backend/` with locked dependencies, an empty `.env.testing` and no cached configuration.

```sh
export APP_ENV=testing DB_CONNECTION=sqlite DB_DATABASE=:memory: DB_URL=''
export APP_KEY="base64:$(openssl rand -base64 32)"
php artisan test --do-not-cache-result --no-ansi --filter=CafeBakeryTest
vendor/bin/pint --test tests/Feature/CafeBakeryTest.php
```
