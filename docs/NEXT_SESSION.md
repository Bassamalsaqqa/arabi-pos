# Next session

## Receiving and SKU history · draft PR #8

[Branch history and owner CSV](field/acceptance-gaps.md) now use saved movement costs and document references. Synthetic downloads passed in both languages across two branches. No posting or schema changes. Verify [draft recovery and profit after losses](field/durability.md) on field devices. The first edit starts a browser-local working copy. Keep the same company, branch, operator, register and browser profile. Review [pending receipts](field/store-workflows.md) before starting any replacement. The new profit fields need the matching API. Unavailable costs must stay unknown. Repeat [checkout timing](field/scan-profile.md) on actual hardware. Keep both demonstrations unchanged.

## Field audit · draft only

The [field review](field/README.md) and [store workflows](field/store-workflows.md) at code revision `c07d9842a099786e291fa4b7bc2ddd09424bcbd2` follow the installed practice build below. Review the [financial cases](field/financial.md), [classification and label proposal](field/legacy.md) and [operator refresh](field/admin.md) before considering any rollout. No hosted records were inspected or changed in this pass. The [search trial](field/profile.md) did not reproduce the isolated five-second stall. Preserve the field measurement requirement. Keep commercial use and changes to existing companies on hold.

See the [public menu tile measurements](performance/menu-cues.md) for the local 960-item comparison.

## Controlled practice deployed · 2027-01-01

[PR #6](https://github.com/Bassamalsaqqa/arabi-pos/pull/6) and [PR #7](https://github.com/Bassamalsaqqa/arabi-pos/pull/7) are live at `5976a169a90247eb19338ec3573d3df9445dda72`. The designated showcase uses a verified immutable branch ID and simulated requests. Keep commercial onboarding and real payments on hold. See [deployment evidence](PRODUCTION_CHECKLIST.md), [measurements](performance/README.md) and the [field sheet](studio/field-trial.md). Repeat the isolated Arabic search stall investigation on representative tills.

Start with [release gates](PRODUCTION_CHECKLIST.md) and [owner decisions](ROADMAP.md). For a live interruption, use [دليل الكاشير](PILOT_RUNBOOK.md) and the [retry rules](API_CONTRACT.md#retries-and-interrupted-trade) first.

The [320 px report captures](studio/audit/README.md#menu-and-reporting) now
show `f72ab525`. Sales figures come first. Open Export to review the sales and
cash definitions. The [original clipping failure](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/53021426305)
remains covered by the four-width test. [Enlarged refunds](STUDIO_TILL_AUDIT.md)
now include a successful posting and a lost response. Review the [catalog
measurements](STUDIO_SCALE.md#follow-up--first-catalog-paint-and-search) and
[server profile](STUDIO_SERVER_PROFILE.md) before further tuning. The isolated
search stall has no confirmed cause.

## Range report timing · 2027-01-01

The range report checks each period for voids of earlier sales inside its existing transaction. An empty reversal branch can then be omitted from repeated order joins. Any matching reversal keeps the signed union. Keep the report in a consistent snapshot. Daily reports and standalone exception reads are unchanged.

Compared with `da0bd81c` using PHP 8.4.29 and private in-memory SQLite. Reuse the [scale fixture](STUDIO_SCALE.md) from the reports section of `scripts/bench-backend-scale.php` on a migrated database, then run SQLite `ANALYZE`. The 732 days include 11,712 orders, 32,208 lines and 244 same-day voids. Product and category queries together took 139 ms of an initial 359 ms baseline.

Time `ReportingService::report` with query logging for ranges ending today, including comparison. Warm each version once, then alternate first runner for 21 pairs on the same fixture. Nearest-rank median / p95 in ms were 334.32 / 429.69 → 315.55 / 372.22 for 366 days and 55.29 / 72.79 → 50.57 / 67.12 for 30 days. Both ranges went from 28 to 30 queries. Serialized outputs matched excluding `asOf`. Moving voids from 366 and 30 days ago one day later also preserved outputs in 11 pairs. With the reversal branch active, annual medians were 509.21 → 413.98 ms and monthly medians 51.69 → 52.33 ms. Annual samples spanned 314–758 ms under variable load, so draw no speed conclusion from this second run. Shared-worker results exclude HTTP and network latency. Independent MySQL 8.4.13 verification compared the same baseline with the report change in `74d52e0c`. On the 732-day synthetic fixture, warm each endpoint and alternate build order for five pairs per case with a fixed clock. Median HTTP times in ms were 316 → 263 for 30 days, 2,840 → 2,449 for 366 days and 2,642 → 2,379 for annual CSV. With a reversal spanning the boundary they were 301 → 285, 2,588 → 2,467 and 2,492 → 2,471 respectively. Small differences may reflect worker noise. All 30 pairs returned HTTP 200 with byte-identical bodies. Query counts increased from 32 to 34. A concurrent committed void appeared only in the next report transaction on the private server. Keep Laravel session isolation at REPEATABLE READ and verify it before admission.

## Annual report timing · 2026-12-31

Local comparison against `fb661e6f` on PHP 8.4.29 and in-memory SQLite. The hourly breakdown now converts UTC buckets with native immutable dates and reuses the UTC zone. SQL and financial calculations are unchanged.

- Time `ReportingService::report` for 366 days ending 2025-12-31, including the previous 366 days. Use the ReportApiTest fixture and copy its first discounted cash sale (one line of two pieces, one payment) at 03, 07, 11 and 15 UTC daily across both periods, 2,928 sales total.
- One warmup each, then 11 pairs alternating execution order on the same fixture. Nearest-rank p50/p95 went from 48.26/50.48 ms to 41.81/46.76 ms (p95 is the maximum). Both ran 22 queries. Serialized results matched except for the excluded generation timestamp.
- This measures the service locally. See the [MySQL and browser measurements](STUDIO_SCALE.md) for the larger comparison.

## Arabi Studio · 2026-12-30

[PR #4](https://github.com/Bassamalsaqqa/arabi-pos/pull/4) updates the till and merchant screens. Existing shop settings stay authoritative. The [comparison gallery](studio/README.md) records the scope, revisions and timings.

- At 200% text, let the tabs scroll away on short screens. Keep the [cash summary and completion action](studio/README.md#payment-at-200-text) together. An untouched cash field shows the amount due once. The amount due, cash received and change must all remain visible at completion.
- Keep [Pay stable during loading and font changes](studio/README.md#restored-payments-and-long-tickets), including a 30-line ticket and long totals. Preserve the single removal action at quantity one and complete Arabic and English labels.
- Keep the [cash recovery instructions](studio/README.md#busy-tills-and-payment-recovery) visible. Review a ticket before retrying a confirmed rejection. Reconcile an uncertain outcome before attempting another payment.
- On short screens, preserve the focus outline inside the scrolling catalog. On [measured returns](studio/README.md#measured-returns-on-a-small-phone), keep the reason, refund method and settlement actions visible together after one deliberate swipe.

Studio changes the POS, menu and Laravel’s default color palette. It requires no database migration. Use the [release gates](PRODUCTION_CHECKLIST.md) and [cutover and recovery procedure](HOSTINGER_DEPLOYMENT.md). The [operator and physical device trials](UI_BILINGUAL_ACCEPTANCE.md) remain pending. Browser results alone cannot certify a live till.

## Private practice shops

[v2026.12.30](https://github.com/Bassamalsaqqa/arabi-pos/releases/tag/v2026.12.30) runs on the [till](https://pos.palsync.net/), [practice menu](https://menu.palsync.net/test-store) and private Laravel backend at `7fa97be7`. Use synthetic records and simulated payments only. The [live trading requirements](PRODUCTION_CHECKLIST.md#before-client-data) remain open.

Before reloading a till, [reconcile pending work](#protect-an-interrupted-shift) on the original device. Then reload admin, till and menu tabs. Verify the branch, drawer and last receipt before continuing. Keep the previous release’s assets available for older tabs.

[Release and recovery evidence](PRODUCTION_CHECKLIST.md#studio-private-practice--2026-12-30) · [Hostinger ZIP](https://github.com/Bassamalsaqqa/arabi-pos/releases/download/v2026.12.30/arabi-pos-hostinger-2026.12.30.zip) · [SHA-256](https://github.com/Bassamalsaqqa/arabi-pos/releases/download/v2026.12.30/SHA256SUMS)

### Verification history

**[Showcase loader](SHOWCASE_CATALOG.md).** Leave the published showcase and legacy classifications untouched. On disposable SQLite and MySQL, verify that both the company code and branch name are required. The first practice branch uses a preset, so add a uniquely named empty, unpublished branch to a marked practice company. Verify one opening movement for 48 units of `PS-WAT-001`. Even with `--force`, ambiguous, unmarked, published or nonempty targets must fail without writes. After a sale or archive, confirm a repeat attempt preserves stock and archived products.

**[Sample inventory review](https://github.com/Bassamalsaqqa/arabi-pos/pull/2#pullrequestreview-6541864333).** Verify the [creation rules](API_CONTRACT.md#practice-companies) in Arabic and English. Only marked practice companies may use samples. For real companies, including unmarked trials and clean starts, verify the first branch and every added branch start with an empty catalog and zero stock. Keep all existing data and classifications.

If an old Admin tab gets a sample rejection, refresh and review the setup. If the reply was lost, retry the saved request unchanged first. Check that a previously successful keyed request still returns the same company or branch without adding stock. Confirm practice exports use `practice-only-catalog.csv` and real exports use `catalog.csv` with the same columns.

Three Chromium scenarios passed on both disposable MySQL and SQLite with app `c789239` and baseline tests `ada9379`. The [two exercises](PILOT_RUNBOOK.md#private-practice-shops) reconciled with zero variance. Extending only the market left the café and blank control unchanged. Platform invoice and payment event counts stayed at zero. After a shared-tablet switch, only the originating shop could recover its pending checkout.

**First integrated run.** App `742a78d` with tests `174a75f` passed 11/11 Chromium cases on disposable MySQL 8.4.13 on the first attempt. [Arabic and English first use](../e2e/client-trials-first-use.spec.ts) covered emulated touch at 360×740, 768×1024 and 800×600, plus keyboard at 1366×768. [Shared-tablet recovery](../e2e/client-trials.spec.ts) kept queued cash and a late reply with the original shop. The market’s new company had no products, stock movements, receipts, held carts, drawer sessions, receivables, bills or platform invoices.

**Revised run.** At `bc8f9b0`, all 11 Chromium cases passed on disposable MySQL on the first attempt with one worker and retries disabled. A stale quote required renewed approval. Correcting a reused password kept the agreed price. Retrying after lost replies recovered the original practice and real shops without duplicates. All 19 activity counts for the new real shop were zero.

The script started counting when the product button became available, before moving focus to it, and stopped when the first receipt appeared. In both languages it recorded 4 taps on emulated touch or 59 keydowns on desktop. At 360×740 with 125% text and 250 ms added per API call, this took 1,183 ms in Arabic and 1,160 ms in English. Each timing covers one automated run including waits and assertions. Operator speed remains unmeasured.

[Operator and hardware checks](UI_BILINGUAL_ACCEPTANCE.md) remain pending. Use the [owner walkthrough](PILOT_RUNBOOK.md#private-practice-shops) for demonstrations. Once practice records exist, [repair forward](HOSTINGER_DEPLOYMENT.md#recovery) to preserve their classification and links.

## Deployed 2026-12-29

At 00:23:42 UTC Hostinger switched the POS frontend and menu to [v2026.12.28.2](https://github.com/Bassamalsaqqa/arabi-pos/releases/tag/v2026.12.28.2) (`a95a696`). At that point the Laravel API remained at `0985e21` with 57 migrations applied and none pending. The full ZIP carries the new revision marker. Its backend code matches the deployed API.

The [public ZIP](https://github.com/Bassamalsaqqa/arabi-pos/releases/download/v2026.12.28.2/arabi-pos-hostinger-2026.12.28.2.zip) matched the [published SHA-256](https://github.com/Bassamalsaqqa/arabi-pos/releases/download/v2026.12.28.2/SHA256SUMS) `59f3aab69290d5856b536bb1dd0eb17d37e58cbe70f58119ed1f6358004ae677`. See [deployment and restore evidence](PRODUCTION_CHECKLIST.md#release-evidence--2026-12-29) and [remaining client gates](PRODUCTION_CHECKLIST.md#before-client-data).

**Menu cache follow-up.** Browser and crawler responses stayed separate in both request orders. The menu API consistently returned 304 for unchanged content. The browser sometimes downloaded the same HTML again. The extra transfer remains unresolved.

Dashboard, receipt history and report defaults follow the branch calendar across midnight and resume. Explicit dates stay selected. Opening debt dates, overdue bills and count defaults use the branch day. [Expense and receipt timestamps](../src/test/business-day.test.tsx) wait for the branch timezone.

If the connection drops while starting a count, choose **مراجعة الجرد المعلّق / Check pending count** on the same register. Retry with the original details. See [count recovery checks](../src/test/stock-count-start.test.tsx).

## Deployed 2026-12-28

Hostinger previously served the POS, menu and API together from [v2026.12.28.1](https://github.com/Bassamalsaqqa/arabi-pos/releases/tag/v2026.12.28.1) (`0985e21`). [PR #1](https://github.com/Bassamalsaqqa/arabi-pos/pull/1) merged as `f8f8f9f` with the same Git tree. ZIP SHA-256 `7e86c2220a5a3abb0b03dd8974029c9d438f73d2f90c2ad64abc8fb886572431`.

Maintenance ran from 21:09:40 to 21:12:32 UTC (172 seconds). Both sites reopened with **57 migrations applied and none pending**. See [release and restore evidence](PRODUCTION_CHECKLIST.md#release-evidence--2026-12-28) and the [remaining client gates](PRODUCTION_CHECKLIST.md#before-client-data).

## Protect an interrupted shift

If the cash return dialog cannot read the ticket or check whether another tab is still handling the money, restore browser storage and choose **حاول مرة أخرى / Try again**. This rechecks the ticket without confirming a return. If saving **أعدتُ النقد / Cash returned** failed, keep this tab open and select the same response again once storage is available. You can save this response even if customer verification failed. Do not hand the customer cash again. Retry customer verification after the dialog closes.

Keep the original tab, device and browser storage. Match the ticket, receipt, drawer and terminal. After renewal, retry only the original sale or collection with its saved key, even with supervisor approval. Never take or return money twice. Release a hold only after proving it is unpaid.

A blank, zero or invalid edit after a positive cash amount keeps the ticket locked. Check the cash with the customer. The previous entry is for reference only. Enter what you hold in **استلمت / Received** if it’s editable. Otherwise use **صحّح المبلغ / Correct amount** and confirm the amount. If you took no cash, choose **ما استلمت نقد / No cash taken** and confirm before clearing a previous positive entry. If saving fails, the decision is only in memory. Keep the tab open, restore storage and choose **حاول مرة أخرى / Try again** on the same decision before taking or returning any money. While one tab shows the instruction to return cash, finish there. If it closed, check whether the cash has already been returned before choosing a response in the other tab. Rehearse [cash corrections](../e2e/cash-correction.spec.ts) on a disposable shop before the pilot.

When a pause during keypad entry leaves two possible cash amounts, checkout stays blocked after Tab, Enter, F8 and reload. Check the cash with the customer. **استخدم / Use** selects the full entry and **احتفظ بـ / Keep** selects the displayed earlier amount. Neither choice submits a sale. Check the change and complete the sale once. If saving fails during entry, keep the tab open and use **حاول مرة أخرى / Try again**. Verify the restored amount and any split payment before continuing. Repeat the [scanner and paused cash checks](../e2e/scanner-guard.spec.ts) on the shop’s actual keypad and scanner before rollout.

If no PIN supervisor is available after cutoff, have the owner check the cashier’s reference in **الصندوق / Drawer** on another signed-in device. Match cash, card, credit, debt, discounts and change. Keep the drawer open during payment review. After renewal, look up the original receipt. If approval expired and the sale is missing, choose **التحقّق مع المشرف / Verify with a supervisor** on the original till. Confirm the saved amounts and discounts before entering a supervisor PIN. If no PIN is available, check the drawer with the owner and contact support.

## Verification history

[Four receipt cases on `d8ccff4`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52391630820/job/162057389002) timed out before printing. The simulated UTC store was a day behind the Hebron API. [All dates](../e2e/receipt-legibility.spec.ts) kept the original receipt visible without changing the print or timezone assertions.

[All 749 browser cases then passed](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52405740423/job/162105112586), but a discount test in both database jobs queried the UTC day for a sale in Hebron. The [corrected fixture](../backend/tests/Feature/ControlledDiscountApiTest.php) fixes the sale at 23:10:59 UTC on December 28 and checks zero receipts on December 28 and one on December 29. [All four jobs passed on `a95a696`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52411340140).

An [earlier CI run](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52366766945) had eight failures and one flaky keypad case. The [second delivery](../e2e/catalog.spec.ts) now confirms the supplier quote, short tills keep scan feedback and payment controls visible, and the keypad title no longer moves the zero key when a warning clears. The exact cause of the missed digit on GitHub remains unconfirmed.

On `0824c7a`, both production builds, type checks, scoped lint and 328 focused unit tests passed. All 27 focused browser cases passed without retries, including those nine cases. See the [final hosted results](UI_BILINGUAL_ACCEPTANCE.md#automated-evidence-only).

The [Composer lockfile](../backend/composer.lock) update cleared five advisories. Both development and production installs passed on PHP 8.2.37. SQLite passed 547 tests and skipped the 73 MySQL-only cases.

Before the dependency update, local MySQL passed 547 regular tests and all 73 concurrency tests after the [second delivery fixture](../backend/tests/Feature/MysqlConcurrentCheckoutTest.php) confirmed the supplier quote. The stale edit still failed, with stock at 14 and two movements.

In Arabic and English, delayed focus after Recount sent input to the wrong field. After earlier timeouts and browser crashes under load, the final local run passed 8/8 without retries. [Eight scans](../e2e/stock-counts.spec.ts) survived reload, and [switching rows](../e2e/merchant-inventory.spec.ts) preserved the selected item’s zero.

Since `b119970`, the till confirms F9 additions on short screens and rejects a 201st row without losing the ticket. On-account amounts stay distinct from cash. Delayed checkout and supervisor decisions require the initiating login. Reconcile uncertain cash before releasing a ticket. A refused retry leaves an unconfirmed refund or void pending.

Use the displayed remaining unit for returns and transfers. Enter the supplier quote when the estimate is stale and explicitly enter zero for a free delivery. In a [focused purchase check](../e2e/purchase-cost.spec.ts), correcting a rejected invoice created one ₪30 bill. All 27 [measured entry tests](../src/test/measured-entry.test.tsx) passed on `a22101a`.

[Earlier CI on `27062d7`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52336239064) passed 1,008 frontend tests. SQLite passed 535 and skipped the 73 MySQL-specific concurrency checks. MySQL passed both groups. See [browser coverage by revision](UI_BILINGUAL_ACCEPTANCE.md#automated-evidence-only).

After an [earlier PHP crash](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52322498990/job/161820537579), the isolated test server ran with OPcache on and JIT off. The cause remains unconfirmed. Production settings are unchanged.

Before these changes, Pint passed locally and all 179 API methods returned at least one success. MariaDB 12.3.4 and MySQL 8.4.13 each passed 535 standard, 73 concurrency and five additional cost and refund checks. These included both orderings of a delayed checkout and recovery.

Before the later search and rendering changes, `f379962` versus `ecba89b` used 100 warm samples each at 1, 30 and 200 lines. Whole-barcode p95 was 55.8, 63.2 and 109.4 ms. Eight digits plus Enter missed 100 ms at every size (108.4, 151.8 and 222.7 ms). Eight Arabic inputs missed 150 ms at 200 lines (156.8 ms). Median cash entry plus submit on the same ticket slowed by 75.7, 73.7 and 46.5 ms. Sequential timings include driver dispatch and application work.

The `0df0198` retest reconciled all 312 sales across 1, 30 and 200 lines. Payments and drawer totals matched at ₪72,072.00, with 24,024 units accounted for and no duplicate submissions. System load invalidated the local timings. The [latest hosted benchmark](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52363345652) stopped under CPU pressure. No valid paired results support an application-wide 80% speed improvement.

For large tickets, repeat the [incremental search, barcode and cash checks](../src/test/pos-grid-cash.test.tsx) in the production browser build at 1, 30 and 200 lines. Measure from the first input through the visible result, including Enter for scans. Check focus, [queued choices](../e2e/slow-options.spec.ts), combined stock across discounted rows and recovery of each cash edit. During a delayed lookup, enter another code and reduce stock on a second till. Verify the first response preserves newer input and the queued scan uses the refreshed balance. Reassign a queued code and require a fresh scan. Change a price while the cashier chooses between two matches and require confirmation of the new price before adding the item. With more than 48 matching products, page through all results, narrow to a late match and check that the first page and scroll position reset. After switching searches or categories, verify that only the new list can trigger automatic paging. Component tests count work. Repeat the paired browser run after changing search, shortcut handling or ticket rendering. Include the scanner wait through confirmed keyboard cash and compare cash plus submit on each ticket before calculating percentiles.

For a lost sale, keep all payments including debt and store credit pending until the server verifies the original receipt and checkout details, a supervisor resolves the sale or a [matching server rejection](API_CONTRACT.md#retries-and-interrupted-trade) arrives. An older server may return a receipt without verification. Keep that sale pending. After a confirmed rejection, verify each tender before correcting it. The till assigns the corrected sale a fresh key and retains it across interrupted receipt cleanup. Follow the [coordinated checkout cutover](HOSTINGER_DEPLOYMENT.md#coordinated-cutover) and verify the delayed-original case in the MySQL concurrency group and browser before release.

If a missing sale used only debt or store credit and a discount needs approval, use **طلب موافقة المدير / Request approval** on the original till after trading resumes. Check the items, discount and account amounts. The till calculates missing line totals from the verified basket on older tickets and retries the unchanged sale with its original key. If a confirmed drawer review was interrupted, reopen Sell or the device review on that browser. The review hides payment details if the device changes. If the browser loses its device ID while a payment is saved, every till in that browser profile must wait. Keep the tab and all browser data intact. Ask the supervisor or support to restore access to the original profile and device ID. Never substitute a new ID. Once restored, recheck the saved ticket and match the receipt, drawer and tender before continuing. A drawer review records the exact cash return or its absence. If the return changes, or an older review cannot identify the return, the payment stays open. Keep the tab and device records intact. Verify the receipt and drawer with the supervisor and contact support. Do not take or return money again.

Checkout and cash handback require IndexedDB in every tab, including those with Web Locks. If another tab is sending the sale, let it finish. If that tab closed, check the saved sale before retrying it with the original key. If storage fails, preserve the original tab and browser data. Restore browser storage access, reload the same ticket and check the original receipt before taking or returning any cash. Verify [the fallback cases](../e2e/tender-lock.spec.ts) against the disposable API.

The [discounted cost migration](../backend/database/migrations/2026_12_28_090000_preserve_discounted_cost_basis.php) adds nullable cost totals and quantities to products, stock movements, order items and transfer items. Historical unit costs stay intact. The migration refuses rollback once exact costs exist. Preserve subsequent transactions and reconcile them before any downgrade.

Changing an existing product’s cost requires [the reviewed cost](API_CONTRACT.md#other-writes). Older tabs can still save unrelated edits and echo an unchanged cost. Reload the POS before replacing or clearing a cost.

The local Laravel browser checks in Arabic and English cover two shipments that both display 0.33. Open the editor at 1.00 for 3 units, receive 3.01 for 9 units in the second session, then save a different cost in the first. Confirm the draft survives, the current shipment is shown on review and only the next deliberate save can replace it. The corresponding concurrent edit and receipt test passed on disposable MySQL and MariaDB.

Repeat that race with a CSV cost of 2.00. The first preview should show 1.00 for 3 units. After rejection, confirm the file, column mapping and update choice survive. Preview again and verify 3.01 for 9 units alongside 2.00 before applying. Local Chromium passed against Laravel with disposable SQLite in Arabic at 320 CSS pixels and English at 1440.

For a catalog copy, use a fresh export. Fractional costs leave `cost` blank and use `costAmount` and `costQuantity` together. Older files still import, but a rounded zero in an old file cannot identify a paid purchase. Check those rows against the original invoice before creating products. On a matching code, clear both purchase fields to keep the branch’s current cost. Disposable MySQL verified margins of ₪6 and ₪204 on sales of ₪10 and ₪1,200 after importing ₪4 and ₪996 per 1,000 units.

### Human and hardware checks still pending

Use a disposable shop and test payments. Run the [Arabic and English tasks](UI_BILINGUAL_ACCEPTANCE.md) with two owners and three counter staff, including someone aged 65+ with little technical experience. Test the platform operator separately. All five must complete a sale and return unaided after fixes, with zero money or stock errors. Complete the device checks on the actual Windows till, scanner, printers, drawer, payment terminal, tablet and phones, plus the [owner and recovery checks](PRODUCTION_CHECKLIST.md#before-client-data) before a supervised pilot.

## Verify the candidate

Use [GitHub-first verification](LOCAL_DEVELOPMENT.md#github-first-verification). On a clean, trusted `main` or `ci/**` checkout already pushed at the reviewed SHA, run `npm run verify:ci`. Automatic local fallback requires a confirmed billing or minutes denial before startup on the first attempt. A local pass cannot clear a hosted test failure. Confirm both disposable MySQL groups, real-API browser tests and both production builds pass on the reviewed revision.

For a POS-only update, compare the live shell and hashed assets with the new package. Verify the unchanged API and menu against their deployed manifests.

Run `e2e/asset-reload.spec.ts` against the local production build. If a till asset fails while the session lookup is pending, the cashier should see Retry with payment blocked. A fresh reload should restore the styled till.

After changing dependencies, run `npm audit` and `composer audit --locked` in their respective roots. Confirm a clean install and run the complete suite, including the Vitest 4 tests.

Use [focused local checks](LOCAL_DEVELOPMENT.md#checks) for diagnosis. On small screens, check the return reason and payment method with enlarged text and confirm unavailable menu items cannot be sent. For layout changes, switch from Arabic RTL to English LTR and back in the running app.

Exercise these cases on disposable data against the [posting rules](DOMAIN_WORKFLOWS.md).

- **Measured returns and transfers.** Check [the quantity cases](../src/test/measured-entry.test.tsx) on a disposable shop in both languages. For 2 kg at ₪20/kg, enter ١, check that both reviews show 1 kg, then verify a ₪20 refund and 1 kg restored. Repeat after a partial return changes the remaining unit. Confirm a refreshed balance preserves typed quantities and explicit unit choices. Check the unit against the remaining balance on supplier returns, transfer receipts and discrepancies.
- **Recovery.** Confirm a pending payment review blocks drawer close even after PIN setup. Race two cash voids and verify one payout, one stock restoration and one review. Cancel an interrupted card reservation only after proving zero payout. Verify the original till cannot proceed.
- **Branches.** Add a branch with samples to a practice company. Lose the creation reply, then edit the branch as owner. As the original administrator, reopen Branches in the same browser and retry the saved request. Verify the owner’s edits survive and opening stock appears only once.
- **Access.** Extend after expiry and exclude the service gap from billing. Check a billing pause separately from a sales pause. A sales pause must stop sales and the menu while allowing settlement. Account unlock must preserve the pause. Reconfirm plan retirement if the affected shops change.
- **Shop setup and payment review.** Run [the bilingual checks](../e2e/platform-setup-review.spec.ts) with the platform company, invoice and touch suites. Check that an unavailable trial or a free plan becoming paid requires an explicit plan choice. Deploy the admin session capability with the UI. Without it, plans are read-only. Verify a tenant-only operator can refresh setup after a billing administrator fixes the price. A visit to Manage plans keeps the draft in memory for the same administrator and clears the owner password. Compare the method, amount and date with each receipt, including a reapplied payment. Verify both sign-ins on the target tablet.
- **Collections.** Check both sides of month-end in `Asia/Hebron`. Count a verified bank correction once on the original payment date and actual refunds on their own dates. Exclude undated payments.
- **Concurrent writes.** While a second till posts, verify balances, midnight aging, statement pages, original collection receipts, delivery quantities and supplier bills. Retry interrupted deliveries with saved quantities. Confirm a newer count survives batch retry and approval.

For an authorized release, follow the [GitHub and Hostinger steps](HOSTINGER_DEPLOYMENT.md) for that SHA. Refresh this handoff after each pass. Record only sanitized evidence and remaining gaps. Keep secrets, customer data and raw logs outside Git.
