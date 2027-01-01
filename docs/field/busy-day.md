# Busy day at a synthetic market

[BusyDayTest](../../backend/tests/Feature/BusyDayTest.php) uses the authenticated Laravel API at application revision `5f2a9f7f`. One owner opens a drawer with ₪200.00, registers 153 tracked products, receives three direct deliveries and pays part of each bill in cash. The test advances the clock between deliveries and during counts. Both counts run on the same simulated 31 December shift.

## Deliveries and trade

Each supplier delivers 51 different SKUs. Each group of three contains eight sealed cartons at ₪6.25 per carton, 27 pieces at ₪0.75 and ten pieces at ₪1.35. The 27 pieces represent two dozen plus three loose pieces. The operator supplies that conversion. A sealed carton uses the API unit `box` and has its own SKU. The test does not exercise automatic unpacking or shared stock across sale units.

The operator reloads each draft and checks its supplier, quantities, units and prices. To simulate missed responses, the test resends each receipt, supplier payment, cash sale and an observation batch with the original keys. It also repeats each count approval.

| Check | Expected reconciliation |
| --- | --- |
| Supplier balances | Three bills of ₪1,423.75 less three payments of ₪50.25 leave ₪1,373.50 each and ₪4,120.50 outstanding. |
| Sales | Four baskets at ₪14.15 each yield ₪56.60 sales. Each basket costs ₪9.10, leaving ₪20.20 total gross margin. |
| Inventory result | Two missing cartons at ₪6.25 less two extra pieces at ₪0.75 give ₪11.00 net loss. ₪20.20 gross margin less ₪11.00 leaves ₪9.20. No expense was posted. |
| Drawer | ₪200.00 + ₪56.60 − ₪150.75 = ₪105.85. Supplier payments do not count as expenses. Closing difference is zero. |
| Stock | 408 cartons and 1,887 pieces received. Four baskets remove four cartons and 12 pieces. Two counts each remove one carton and add one piece. Final stock is 402 cartons and 1,877 pieces. |
| Valuation | ₪4,271.25 received − ₪36.40 sold − ₪11.00 net count loss = ₪4,223.85 at fixture costs. |

The monthly cycle covers one supplier's 51 items. The annual count covers all 153. In each, a sale invalidates an unsaved observation. The operator reloads and recounts, pauses after saving 40 lines, attempts an incomplete submission and resumes. A second sale posts during review. The test checks every approved quantity, every product balance and the signed stock movement totals. It expects exactly 169 movements, including four count adjustments.

## Overlapping requests

[MysqlBusyDayTest](../../backend/tests/Feature/MysqlBusyDayTest.php) isolates one SKU and two operators. A cashier sells three pieces for ₪8.25 while an owner approves a physical count of 11 against 12 on record. One transaction pauses after taking the shared tenant lock. A second PHP process commits the other request before the first takes the branch lock.

Both monthly and annual cases exercise both commit orders. The approval snapshot must show eight if checkout commits first or 11 if approval commits first. The movement ledger must show 12 → 9 → 8 for checkout first and 12 → 11 → 8 for approval first. Either way the shelf ends at eight, with two stock movements, one payment and ₪28.25 expected in the drawer including the ₪20.00 float.

## Reproduction

Local verification on 1 January 2027 passed the 153-product case on SQLite (2,298 assertions) and all five cases on private MySQL 8.4.13 (2,374 assertions). The MySQL server used a Unix socket with networking disabled and a READ-COMMITTED server default.

From `backend`, use the test environment with an isolated application key and no cached configuration. Run `php artisan test tests/Feature/BusyDayTest.php` with in-memory SQLite. For both fixtures, run `php artisan test --filter=BusyDayTest` with the parent and child processes pointed at the same disposable MySQL database. The MySQL tests migrate and truncate tables. The existing MySQL CI job runs the large fixture in the ordinary suite and the four overlap cases in the `mysql-concurrency` group.

## Scope

These are synthetic API and database checks. The separate race fixture controls the order of overlapping transactions. It does not measure lock contention under load, operator speed, network failure, browser recovery, scanner hardware or live hosting.
