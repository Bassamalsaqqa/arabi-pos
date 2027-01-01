# Workflow measurements
Production bundles from `5976a169` and field audit checkpoint `62736cd8`, disposable SQLite shops, headless Chromium, one successful trace per row and revision. The original transfer run lost its browser and was repeated separately. Both builds received the same till driver. The two new branch tests ran separately on the candidate. Later scanner work is measured in [Store workflows](store-workflows.md).

In each cell, a single number means both runs matched. Arrows show earlier → later. Pointers include taps. Keys count keydown events. Inputs include automated fills and changes. Focus includes programmatic moves. A scroll burst starts after a pause of 200 ms. Reads and writes count browser API requests including background refreshes. Their durations can overlap. They cannot establish human waiting time. These counts include scripted correction, reload and recovery steps, including intentionally invalid input. They do not measure human mistakes, time spent reading, assistive technology or every possible path.

| Full test journey | Pointers | Keys | Inputs | Focus | Scroll bursts | GETs | Other requests |
|---|---:|---:|---:|---:|---:|---:|---:|
| Customer and credit terms | 12 | 0 | 5 | 22 | 0 | 24 | 3 |
| Exact cash and hold AR | 6 | 0 | 0 | 10 | 0 | 16 → 15 | 3 |
| Exact cash and hold EN | 6 | 0 | 0 | 10 | 0 | 15 | 3 |
| Expense recovery | 5 | 2 | 3 | 11 | 0 | 13 | 2 |
| Menu draft through QR | 12 | 0 | 8 | 29 | 4 | 6 | 3 |
| Company timeline | 2 | 0 | 0 | 3 | 1 | 11 | 0 |
| Setup and first product | 6 | 0 | 8 | 16 | 0 | 15 | 4 |
| Annual invoice | 17 | 0 | 11 | 34 | 4 → 2 | 27 | 6 |
| Late extension | 1 | 0 | 0 | 9 | 0 | 14 | 1 |
| Unpriced trial | 3 | 1 | 6 | 12 | 2 | 10 | 1 |
| Plan edit | 5 | 0 | 4 | 10 → 11 | 3 | 12 | 2 |
| Renewal | 2 | 0 | 1 | 5 → 4 | 1 | 14 | 1 |
| Reset filters | 1 | 1 | 2 | 6 | 2 | 10 | 0 |
| Delivery, payment and credit | 15 | 0 | 12 | 28 | 0 | 23 | 7 |
| Collection to report | 3 | 4 | 0 | 11 | 2 | 13 | 0 |
| Financial settings | 5 | 11 | 17 | 10 | 1 | 9 | 1 |
| Staff lifecycle | 12 | 0 | 10 | 22 | 0 | 11 | 5 |
| Permission refresh | 4 | 0 | 6 | 13 | 0 | 83 → 82 | 2 |
| Stock count EN desktop | 8 | 0 | 1 | 14 | 0 | 15 | 5 |
| Stock count EN 320 | 8 | 0 | 1 | 14 | 3 | 15 | 5 |
| Subscription pause | 6 | 0 | 6 | 13 | 0 | 46 → 43 | 1 |
| Supplier correction | 3 | 0 | 3 | 7 | 1 | 17 | 1 |
| Transfer discrepancy | 11 | 0 | 8 | 25 | 0 | 24 → 25 | 5 |
| Report to shelf | 7 | 2 | 4 | 10 | 0 | 9 | 0 |

The ready wide till uses one tap to add, one to hold, two to resume and two for exact cash including Finish. Reopening a clean catalog on another branch takes two choices instead of four. See [branch controls and the guarded exceptions](branches.md). Each branch trace includes one extra selection to test clearing a bulk edit, plus two Enter keys for the return leg. The test verifies there is no drawer request. Additional reads after a change are intentional when needed to replace a stale total. Small differences in asynchronous events from these individual runs cannot establish a performance trend.

To reproduce, run the named Playwright suites from the repository in isolated fixtures with a context init script counting trusted pointerdown, keydown, input, focusin and capture-phase scroll events, and count requests to the API from the browser context. Start before visiting the target and stop after the final assertion. Record corrections, help and idle waits separately in the [field trial](../studio/field-trial.md).
