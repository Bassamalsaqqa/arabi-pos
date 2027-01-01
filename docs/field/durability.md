# Receiving interruptions and the owner result

[Receiving test](../../e2e/receiving-durability.spec.ts) · [Owner test](../../e2e/inventory-profit.spec.ts) · [Arabic report](screens/profit-ar.png) · [English report](screens/profit-en.png)

## Successful delivery before any rejected scan

At `bbca55b0`, an accepted camera label followed by three cartons at ₪2.25 and a refresh left the supplier blank. The checkpoint waited for a failed scan. The fix writes the first edit immediately, groups subsequent changes for up to 150 ms and flushes on visibility change, page exit, unmount and submission. Abrupt process termination before a flush can lose the latest edits. The working copy depends on available storage in the original browser profile. A local draft does not reserve stock.

The Chromium fixture uses a 390 × 844 viewport, local Laravel, SQLite and a synthetic supplier. The API creates a catalog. The operator enters the delivery through the interface. One generated Code 128 camera frame supplies the first code. The next 149 distinct codes use F9 and alternating Tab and Enter. There are no rejected scans.

| After entry | Interruption | What to check on return |
|---|---|---|
| 1 | Reload | Selected supplier, three cartons and the entered cost of ₪2.25 |
| 40 | Navigate to Products and back | Every code and quantity including 500 g |
| 100 | Take the context offline, signal page exit, close the tab and open a fresh context online with only the saved browser profile state | Same operator and browser profile, all prior entries and 500 ml |
| 150 | Reload | Every code and quantity, first cost and ability to review |
| Review | Enter RM-150, reload and reopen the purchase draft | Supplier invoice and recorded quantities |
| Confirmation | Drop the reply after server commit, reload and retry | Same idempotency key, HTTP 200 replay, one receipt with one bill, all 150 stock balances, empty new form |

The expected bill is 147 × ₪2.00 + 2 × 0.5 × ₪2.00 + 3 × ₪2.25 = **₪302.75**. A separate Arabic check denies storage writes, checks the visible warning, restores storage, saves a supplier selection, discards it and reopens the form. Storage failure requires keeping the page open. The test deliberately reloads to verify the failed save is never presented as successful.

The two-tab case drops the purchase draft creation response before stock posting. A second tab must reload the reserved count and cannot change its scan mode or quantity. Its retry must preserve the original key and body, return the original order ID and leave exactly one draft. This is distinct from losing the later confirmation reply.

Independent review identified competing tab writes, ambiguous creation, changed price quotes and a failed storage reservation that could bypass revalidation. [Regression tests](../../src/test/draft-purchase-scanning.test.tsx) cover automatic costs changing from ₪5 to ₪8 or unknown, explicit supplier prices, failed reservation before sending and interrupted cleanup after success. A corrupt pending request stays blocked. Reconcile purchase history with the manager before any replacement. Browser storage cannot prove the server outcome by itself.

This is a browser simulation. It does not test process eviction, a complete device restart, a physical lens, actual handheld scanner timing or offline financial posting. Use the [field worksheet](../studio/field-trial.md) on real equipment.

## Owner result

The [bakery](cafe-bakery.md) includes a restocked refund. The separate browser test creates an equivalent net sale of five pieces. Before any sale, ₪3.75 in damage and expiry produces a negative result. After the sale the dashboard and range report show ₪11.25 gross margin, ₪3.75 net losses and ₪7.50 after losses. Adding ₪2 of expenses leaves ₪5.50. Both languages run at 360 × 740. Open the calculation explanation for what counts as a loss. A negative loss is a net gain.

The [153-product day](busy-day.md) includes two approved inventory counts. Its ₪20.20 margin less ₪11 in net count losses leaves **₪9.20**. Paying suppliers affects the drawer and the payable. It does not reduce profit a second time.

The [report tests](../../backend/tests/Feature/ReportApiTest.php) distinguish an unknown cost from zero, preserve signed fractional adjustments across local dates and withhold amounts that cannot retain cent precision. [Transfer tests](../../backend/tests/Feature/InventoryTransferApiTest.php) attribute confirmed transit losses to the sender. No historic postings change.

## Reproduce in an isolated checkout

Use the repository's test dependencies and a disposable Laravel test environment. Run the browser runner with its sandbox enabled.

```sh
E2E_BUILD=1 npm run test:e2e -- receiving-durability inventory-profit --retries=0 --reporter=list
npx vitest run --maxWorkers=1 src/test/receiving-checkpoint.test.ts src/test/reports-and-dashboard.test.tsx src/test/reporting.test.ts
cd backend
APP_ENV=testing DB_CONNECTION=sqlite DB_DATABASE=:memory: DB_URL='' php artisan test --filter='ReportApiTest|BusyDayTest|CafeBakeryTest|InventoryTransferApiTest'
```

## Local verification

At application revision `c07d9842`, all three Chromium recovery cases passed with retries disabled. The earlier integrated seven-case run at `ffe2dc8d` covered those flows, both owner report languages and both direct-delivery exception journeys. After the quota follow-up, the direct draft suite passed 21 cases. SQLite passed 620 tests with 19,868 assertions and skipped 79 MySQL-only cases on the same backend. Hosted verification is recorded on the draft PR. No installation or live record was changed.
