# Financial lifecycle checks

On 1 January 2027, **34 focused Laravel cases passed with 2,202 assertions** against application revision `5976a169a90247eb19338ec3573d3df9445dda72`. The six new cases passed in 2.47 s with 1,023 assertions. The 28 existing cases passed in 5.06 s with 1,179 assertions. Both final runs had zero skips, warnings, failures or test retries. These are local results on PHP 8.4.29 and in-memory SQLite 3.46.1.

## New scenarios

[FieldFinancialLifecycleTest](../../backend/tests/Feature/FieldFinancialLifecycleTest.php) creates disposable companies, branches and owners. It logs in through Laravel and posts the products, drawer, orders, collections and returns through the authenticated JSON routes. It rereads the receipts and balances, checks database snapshots and compares the reports with expected cents. No application money, allocation or unit conversion helper supplies the expectations.

The new cases use the in-process HTTP test client, ILS, no tax, 12 March 2026 and a zero opening float. The owner works in Ramallah unless a row names another branch. Fixtures include English and Arabic labels. Browser locale, controls, physical devices and network timing are outside these checks.

| Action and fixture | Expected | Observed and evidence | Status |
|---|---|---|---|
| Open, edit, sell and restock olive oil | 12 L = 12,000 ml. Alert at 3 L = 3,000 ml. Price ₪25.50/L, cost ₪16.40/L | [Measured sale](../../backend/tests/Feature/FieldFinancialLifecycleTest.php#L236) sold 9.125 L (9,125 ml). Stock fell to 2,875 ml. Returning 125 ml then 9,000 ml restored 12 L. | Pass |
| Repeat with Jericho dates | 15 kg = 15,000 g. Alert at 3 kg = 3,000 g. Price ₪12.50/kg, cost ₪8.24/kg | [Measured sale](../../backend/tests/Feature/FieldFinancialLifecycleTest.php#L236) sold 12.375 kg (12,375 g). Stock fell to 2,625 g. Returning 375 g then 12,000 g restored 15 kg. | Pass |
| Hold, resume and sell two ₪1.00 pieces of water with ₪0.20 off | ₪1.80 due. Reject ₪1.00 tender, accept ₪5.00 with ₪3.20 change. Preserve the held ticket on rejection. | [Cash sale](../../backend/tests/Feature/FieldFinancialLifecycleTest.php#L44) had one line, ₪1.00 cost and ₪0.80 margin. Active holds went 0 → 1 → 0. Rejection left stock at 9 with no payment. Sale left 7. | Pass |
| Abandon a quote, then refund both pieces and close | No effect from the preview. Restore stock and keep the original receipt linked. Count ₪0.00. | [Refund and close](../../backend/tests/Feature/FieldFinancialLifecycleTest.php#L44) posted +₪1.80 and −₪1.80. Gross cash received and returned each stayed ₪1.80. Net sales, profit, expected and counted cash and difference were zero. Stock returned to 9. Another refund was rejected. | Pass |
| Sell three ₪1.00 pieces on one line, discount ₪0.01 and return one at a time | Cumulative thirds of 299 cents round to 100, 199 and 299. | [Three returns](../../backend/tests/Feature/FieldFinancialLifecycleTest.php#L102) paid ₪1.00, ₪0.99 and ₪1.00. Drawer went ₪2.99 → ₪1.99 → ₪1.00 → ₪0.00. Stock went 6 → 7 → 8 → 9. Fourth quote and posting refused. | Pass |
| Take ₪1.20 cash and ₪1.80 debt, collect ₪0.65, return three damaged pieces | Pay back ₪1.85 cash, cancel ₪1.15 debt and retain ₪1.50 cost. | [Partial repayment](../../backend/tests/Feature/FieldFinancialLifecycleTest.php#L129) required a revised payout choice. Receipt and export controls agreed. Debt, net sales and drawer reached zero. Stock stayed at 6 and profit was −₪1.50. | Pass |
| Use the same SKU and retry keys in two companies | Keep Ramallah water and Jericho bread, receipts and money separate. | [Two owners](../../backend/tests/Feature/FieldFinancialLifecycleTest.php#L186) posted ₪2.00 and ₪2.50 separately. Jericho saw only bread, stock 29 and its own posting. Ramallah stock stayed at 7. Foreign balance, receipt and return quote gave 404. | Pass |

### Measured sale arithmetic

The [API](../API_CONTRACT.md) carries quantities in litres or kilograms to three decimal places. The test expresses physical balances in integer ml or g and compares their sale-unit equivalents with the API and stock movements. Cost is per litre or kilogram. For example, 9.125 × ₪25.50 = ₪232.6875 before rounding the sale to ₪232.69. At ₪16.40 per litre the cost is ₪149.65.

| Product and stage | Signed cash posting | Net sales and expected drawer | Cost still sold | Gross margin and estimated profit | Low stock |
|---|---:|---:|---:|---:|---|
| Oil sale | +232.69 | 232.69 | 149.65 | 83.04 | Yes |
| Return 0.125 L | −3.19 | 229.50 | 147.60 | 81.90 | Yes at 3 L |
| Return 9 L | −229.50 | 0.00 | 0.00 | 0.00 | No |
| Dates sale | +154.69 | 154.69 | 101.97 | 52.72 | Yes |
| Return 0.375 kg | −4.69 | 150.00 | 98.88 | 51.12 | Yes at 3 kg |
| Return 12 kg | −150.00 | 0.00 | 0.00 | 0.00 | No |

Both products rejected a stale opening balance, a three-decimal price and a four-decimal threshold. A saved edit to ₪30.00 price and ₪19.55 cost left historical unit prices, costs and Arabic names intact on returns. A quote exceeding the remainder by just 1 ml or 1 g failed. Opening, sale and return retries reused their original IDs. Each cash posting matched its payment and drawer event. Daily and range summaries matched at each stage. The accountant CSV had one signed row per document with the correct date, currency and original receipt link.

## Existing scenarios rerun

These are selected API tests using their own synthetic stores. Each row links to the relevant cases. Counts include each data set. Store names below identify the fixtures. All use the same device and locale scope as the new checks.

| Cases | Action, role and store | Expected and observed | Evidence | Status |
|---:|---|---|---|---|
| 3 | Owner, cash-control. Void a debt sale, split a return, refund one cent in thirds | Void restored 10 pieces and cleared ₪18 debt. A ₪5 damaged return allocated ₪2 cash and ₪3 card. The cent paid out 0, 1, 0. | [Void](../../backend/tests/Feature/CashControlApiTest.php#L227), [split](../../backend/tests/Feature/CashControlApiTest.php#L389), [cent](../../backend/tests/Feature/CashControlApiTest.php#L433) | Pass |
| 3 | Manager, cashier and owner, separate catalog stores. Reconcile, restrict edits and retry | Traced opening and adjustments. Unexplained stock remained visible. Cashier writes and private stock reads were denied. Retried waste reduced 4 to 3 once. | [Balance](../../backend/tests/Feature/CatalogInventoryApiTest.php#L56), [access](../../backend/tests/Feature/CatalogInventoryApiTest.php#L278), [retry](../../backend/tests/Feature/CatalogInventoryApiTest.php#L356) | Pass |
| 1 | Cashier and manager, discount-shop | A ₪4 reduction required a manager grant. The approved ₪16 checkout succeeded once. | [Discount limit](../../backend/tests/Feature/ControlledDiscountApiTest.php#L106) | Pass |
| 2 | Owners, customer-shop, other-shop and debt-pay | Debtor archive blocked and foreign account hidden. A replayed ₪5 collection left ₪15 due. Changed payload and overpayment failed. | [Isolation](../../backend/tests/Feature/CustomerAccountApiTest.php#L138), [repayment](../../backend/tests/Feature/CustomerDebtPaymentApiTest.php#L16) | Pass |
| 2 | Owner, cash-control. Four tenders, collection, supplier payment, expense and safe drop | Expected ₪135, counted ₪134.50 and variance −₪0.50. Next zero shift closed evenly. A refunded collection could not be returned twice. | [Drawer and CSV](../../backend/tests/Feature/DrawerAccountingTest.php#L226), [second payout](../../backend/tests/Feature/DrawerAccountingTest.php#L497) | Pass |
| 4 | Owner, Source and Destination branches. Transfer five, accept three and reject two | Only the source could record the two returned units. Source ended at 7, destination at 5 and transit at zero across unknown, zero and priced cost cases. Inaccessible destination refused. | [Branch access](../../backend/tests/Feature/InventoryTransferApiTest.php#L113), [resolution](../../backend/tests/Feature/InventoryTransferApiTest.php#L134) | Pass |
| 1 | Owner, pos-shop. Recover a checkout after a return | Original receipt stayed unchanged and recovery returned current stock 1 and version 3. | [Stock recovery](../../backend/tests/Feature/PosCheckoutApiTest.php#L79) | Pass |
| 1 | Owner, purchase order store. Return discounted goods after partial payment | Supplier returns of ₪0.33, ₪0.34 and ₪0.33 settled the bill and left ₪0.50 credit. Only the same supplier could use it. | [Purchase returns](../../backend/tests/Feature/PurchaseOrderApiTest.php#L265) | Pass |
| 2 | Cashier and owner, reports store. Restrict exports and void across midnight | Cashier report and export requests returned 403. Original CSV stayed unchanged. Next day showed −₪10. | [Permissions](../../backend/tests/Feature/ReportApiTest.php#L244), [later void](../../backend/tests/Feature/ReportApiTest.php#L300) | Pass |
| 6 | Owner, studio. Correct supplier payment, count shortage, test Hebron day boundaries and refund weighed portions | Supplier balance ended at ₪24, drawer ₪100. Shortage kept ₪3 unit cost. Both 23-hour and 25-hour days included ₪40 sales and ₪25 margin. Six portions reconciled ₪3.00 and ₪2.99. | [Stock and day tests](../../backend/tests/Feature/StudioInventoryTest.php) | Pass |
| 3 | Owner, reports store. Restock or damage a return, pay expenses, reverse a collection | With a ₪5 expense, profit was ₪20 after restock and ₪0 after damage. Reversing a ₪15 collection once restored ₪20 debt. Reports and accountant exports matched. | [Reconciliation](../../backend/tests/Feature/StudioReconciliationTest.php) | Pass |

## Reproduction and limits

Use a disposable checkout with the locked backend dependencies, an empty `backend/.env.testing`, no cached configuration and an ephemeral test key. From `backend/`, run the following in an isolated test environment.

```sh
export APP_ENV=testing DB_CONNECTION=sqlite DB_DATABASE=:memory:
export APP_KEY="$(php -r 'echo "base64:".base64_encode(random_bytes(32));')"
php artisan test --do-not-cache-result --no-ansi tests/Feature/FieldFinancialLifecycleTest.php
php artisan test --do-not-cache-result --no-ansi --filter='Studio(Reconciliation|Inventory)Test|test_(mixed_day_reconciles|cashier_can_read_catalog|cashier_cannot_read_manager|cashier_limit_requires|void_reverses_stock|return_uses_saved_split|net_discount_returns_round|five_sent_three_received|a_later_void_is_posted|customer_with_debt_cannot|debt_payment_is_idempotent|a_collection_cannot_be_paid_back_twice|reconcile_scoped_opening|transfer_cannot_target|a_lost_stock_or_percentage|checkout_stock_is_final|one_cent_distributed)'
```

Replayed requests simulate a lost response after commit. Actual concurrent transactions need the separate MySQL jobs. Existing tests cover [duplicate checkout and last stock](../../backend/tests/Feature/MysqlConcurrentCheckoutTest.php#L173), [collection against close](../../backend/tests/Feature/MysqlConcurrentCheckoutTest.php#L976) and [competing card refunds](../../backend/tests/Feature/MysqlConcurrentCardReturnTest.php#L27). These jobs and the full suites were outside this run. Card confirmation is simulated. No real funds, external recipients or production data were used.

These API tests cannot establish the product form defaults, browser refresh timing, keyboard focus after cancel, locale rendering, printing or hardware behavior. Tax was unconfigured. General ledger and tax certification, field trials and live release checks remain separate [release gates](../PRODUCTION_CHECKLIST.md).
