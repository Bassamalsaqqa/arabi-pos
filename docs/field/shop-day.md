# Shop-day accounting and stock

All three fixed-value journeys passed on 1 January 2027 against the unchanged Laravel application at `62736cd88e6ff5c904376abc108e558b67e5fce9`. [ShopDayTest](../../backend/tests/Feature/ShopDayTest.php) passed four cases with 893 assertions in 3.72 s. The sale during a count has two timings. The broader SQLite run, including those four cases, passed 600 tests with 16,968 assertions in 75.84 s.

Each case starts with a separate synthetic shop, a zero cash float, ILS, no taxes or fees and the business date 12 March 2026. Only the tenant, branches, staff and memberships are seeded. The tests log in and post through Laravel's authenticated JSON routes. No runtime changes were needed.

## Expected and observed balances

Amounts are ILS. Every figure below matched. Net sales equal the increase in expected drawer cash in these cash-only cases. The counted drawer matched the expected cash at close in all four runs, including a retry.

| Checkpoint | Shelf quantity | Shelf value | Net sales | Net cost sold | Gross margin | Supplier due |
|---|---:|---:|---:|---:|---:|---:|
| [Water after partial receipt](../../backend/tests/Feature/ShopDayTest.php#L325) | 20 pieces | 40.00 | — | — | — | 40.00 |
| [Sell 3 and restock 1](../../backend/tests/Feature/ShopDayTest.php#L62) | 18 pieces | 36.00 | 7.00 | 4.00 | 3.00 | 40.00 |
| [Receive the transfer](../../backend/tests/Feature/ShopDayTest.php#L150) | A 14 + B 4 = 18 | 36.00 | 7.00 | 4.00 | 3.00 | 40.00 |
| [Approve the shortage](../../backend/tests/Feature/ShopDayTest.php#L273) | A 13 + B 4 = **17** | 34.00 | 7.00 | 4.00 | 3.00 | 40.00 |
| [Sale during review](../../backend/tests/Feature/ShopDayTest.php#L203) | **8** pieces | 16.00 | 3.50 | 2.00 | 1.50 | 0.00 |
| [Sale before save, then recount](../../backend/tests/Feature/ShopDayTest.php#L214) | **8** pieces | 16.00 | 3.50 | 2.00 | 1.50 | 0.00 |
| [Dates after selling 0.750 kg](../../backend/tests/Feature/ShopDayTest.php#L292) | 14.250 kg | 256.50 | 21.00 | 13.50 | 7.50 | 270.00 |
| Dates after a full restocking refund | 15.000 kg | 270.00 | 0.00 | 0.00 | 0.00 | 270.00 |

[Reconciliation](../../backend/tests/Feature/ShopDayTest.php#L455) compares daily and range summaries, the product row and CSV, supplier totals and drawer stats. The tests calculate shelf value from reloaded product quantity and unit cost, and net cost sold from signed receipt quantities and stored cost snapshots. These are independent checks of the reported margin. The combined quantity comes from both stored balances. Each movement is checked against its source document, branch, product, quantity, resulting balance and cost. A dash indicates a sales figure outside that checkpoint.

## Posting and recovery

- **Water.** Barcode `012345678905` kept its leading zero. Ordering 24 at 2.00 left the shelf empty. Billing the full 48.00 failed. Accepting 20, rejecting 2 and backordering 2 produced one linked unpaid bill for 40.00. Reusing that invoice number on a second delivery at 3.00 failed and preserved the first cost and quantity. Selling 21 failed without an order or payment. The sale of 3 took 10.50 and left 17. The return paid out 3.50.
- **Transfer and count.** Dispatch took 4 from A and showed 4 in transit while B held zero. B had a matching product with cost set to 2.00. A receipt of 5 failed. Receiving 4 cleared transit. B could not read A's stock balance and showed zero sales and bills. The final count posted one correction of −1 worth 2.00. Six movements covered both branches.
- **Two people counting and selling.** The independent count fixture uses water at 2.00 cost and 3.50 price. The owner observed 9 against 10. After submission, a separate cashier sold 1 and could not approve the count without manager approval. The owner's approval applied the observed shortage to the remaining 9. In the second timing the sale reached the server first. The stale 9 was rejected and the blank line blocked submission. A fresh observation of 8 against 9 recorded one shortage. Both paths preserved the cashier's sale and the owner's dated adjustment.
- **Dates.** A credit purchase of 15.000 kg at 18.00/kg established the cost. The reopened sale and return retained kg and 28.00/kg. The quote for 0.751 kg failed. The full 0.750 kg refund returned 21.00 to the customer and recovered 13.50 of cost. The supplier bill stayed unpaid.
- **Retries.** Replayed purchase receipts, sales, refunds, transfer dispatch and receipt, count observations, approvals and drawer closes produced no duplicate financial or inventory effects. These are sequential requests simulating a lost response after a successful posting.

## Reproduce

Use an isolated checkout with locked backend dependencies, an empty `backend/.env.testing` and no cached configuration. Run from `backend/` with a disposable key.

```sh
export APP_ENV=testing DB_CONNECTION=sqlite DB_DATABASE=:memory:
export CACHE_STORE=array SESSION_DRIVER=array MAIL_MAILER=array QUEUE_CONNECTION=sync
export APP_KEY="base64:$(openssl rand -base64 32)"
php artisan test --do-not-cache-result --no-ansi --filter=ShopDay
php artisan test --do-not-cache-result --no-ansi --exclude-group=mysql-concurrency --compact
```

| Observed live | Automated fixture | Real hardware | Blocked or outside scope | Unsupported |
|---|---|---|---|---|
| No live access | In-process Laravel HTTP and SQLite in memory | None | MySQL locking, actual disconnects, browser interactions, Arabic and English layouts, scanner timing and printing were outside this run | No missing posting operation found in these three cases |
