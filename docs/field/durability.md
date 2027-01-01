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
