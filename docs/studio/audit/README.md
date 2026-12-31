# Studio post-release checks

Base `253b082e`. Synthetic data only. The live release remains `7fa97be7`.
No migration, live configuration change, real order, payment or pilot is included.
The [activation procedure](../../ONLINE_MENU_SPEC.md#separate-approval-before-activation)
requires verifying the immutable showcase branch ID and coordinating the API configuration and menu build. Merging alone cannot activate simulation. Public reachability is independent of
the private trading policy.

## Menu and reporting

Local production builds used disposable fixtures. Menu captures are from
`fb661e6f`. Checkout is from `21eb7255`. Reports are from `f72ab525`. The QR test supplies the showcase API projection in the browser.
`OnlineMenuApiTest` verifies the real server projection, unchanged merchant
response after deselection, stale validator and private-company denial.
WhatsApp navigation is intercepted. See the [till trials](../../STUDIO_TILL_AUDIT.md) for the zoom and refund protocol.

| Arabic | English |
| --- | --- |
| [200% payment](finish-chromium-ar-568.png) | [200% payment](finish-chromium-en-568.png) |
| [QR catalog](menu-practice-ar.png) | [Local preview and restart](menu-practice-preview-en.png) |
| [Sales figures](report-summary-ar.png) | [Sales figures](report-summary-en.png) |
| [Export definitions](report-export-ar.png) | [Export definitions](report-export-en.png) |
| [125% net sales](large-reports-ar-320.png) | [125% net sales](large-reports-en-320.png) |

At 320×568 both languages show the full net sales amount before scrolling.
Previously the [English](https://github.com/Bassamalsaqqa/arabi-pos/blob/d6cf3157/docs/studio/audit/report-summary-en.png)
and [Arabic](https://github.com/Bassamalsaqqa/arabi-pos/blob/d6cf3157/docs/studio/audit/report-summary-ar.png)
reports put field names above the figures. Open Export to read the explanation.
The Sales summary item references it for screen readers. Escape restores focus.
The [CSV contract](../../API_CONTRACT.md) retains the original field definitions.
At 125% text, `merchant-summary.spec.ts` checks the full amount at 320, 768,
1,024 and 1,366 px, including the customer and supplier summaries.

Run `POS_EVIDENCE_DIR=/absolute/private/path E2E_BUILD=1 npm run test:e2e -- e2e/menu.spec.ts e2e/reports.spec.ts e2e/merchant-summary.spec.ts --retries=0`.
The preview test uses Chromium forced colors and 200% root type at 320×568,
568×320, 600×360, 640×360, 768×1024, 1024×576 and 1366×768. It checks horizontal
fit and minimum 44 px buttons. These are simulated conditions. The [field
sheet](../field-trial.md) covers physical devices and assisted use.

## Independent expected amounts

The figures below are fixed assertions in the Laravel tests. They use ILS,
zero tax and isolated drawers. No pricing helper generates the expectations.

| Scenario | Expected reconciliation |
| --- | --- |
| Two units at 50 each, cost 20 each, discount 10 | One sale after replay. Tender 100, change 10, drawer 90, stock −2, margin 50. |
| Refund 45 and spend 5 cash | Net 45, drawer 40. Restock leaves stock −1, margin 25 and estimated profit 20. Damaged leaves stock −2, margin 5 and estimated profit 0. |
| Split 30 cash, 40 card, 20 debt | Collect 15 in cash for drawer 45 and debt 5. Reversing once restores 30 and 20. Sales remain 90. |
| Six 25 g returns | 150 g at 3.00 returns six times 0.50. At 2.99 the fourth portion returns 0.49 and the rest 0.50. |
| Supplier receipt 10 × 3, payment 12 | Payable 18 and drawer −12. Returning two credits 6. Correcting the unpaid 12 restores the drawer and leaves 24 due. |

[StudioReconciliationTest](../../../backend/tests/Feature/StudioReconciliationTest.php)
checks receipt, ledger, stock, drawer, daily and range reports, postings and
controls. [StudioInventoryTest](../../../backend/tests/Feature/StudioInventoryTest.php)
covers partial returns, supplier balances, shortage cost and both Hebron clock
changes. [ReportApiTest](../../../backend/tests/Feature/ReportApiTest.php)
covers zero and missing costs, incompatible quantities, historical periods, later
voids, receipt labels and practice downloads. The [export contract](../../API_CONTRACT.md)
retains existing keys. No evidence here establishes a posted loss.

## Further verification

See [scale measurements and reproduction](../../STUDIO_SCALE.md) for both builds.

- `PracticeProvisioningTest`, `PlatformCollectionsTest`, `PlatformInvoiceTest`
  and `client-trials-first-use.spec.ts` exercise private samples, exclusion,
  invitation and clean-start separation. Use a fresh company for real records.
- `trading-day.spec.ts`, `drawer.spec.ts`, `reports.spec.ts`, `discount-rows.spec.ts`
  and `card-reservations.spec.ts` cover closing, corrections, interrupted
  tender and recovery. Only the MySQL concurrency job proves two-till locking.
- The local production builds share the manifest, icons and social artwork.
  The social metadata fixture checks both languages. The diagnostics fixture
  drops synthetic raw errors and malformed records. Neither checks account
  credential revocation.
- [Operator evidence](../../PRODUCTION_CHECKLIST.md#evidence-still-required-before-a-pilot)
  and [pilot prerequisites](../../PRODUCTION_CHECKLIST.md#before-client-data)
  remain outstanding. No claim of 80% faster operation is supported.
