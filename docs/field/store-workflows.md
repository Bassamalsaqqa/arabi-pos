# From delivery to close · من الاستلام للإغلاق

Use isolated shops and test money. The installed practice release is `5976a169`. The live column below summarizes the supplied field review. We did not log in to either demonstration, contact anyone or post anything on the hosted service.

## One code, different jobs

[Shopify’s transfer receiving workflow](https://help.shopify.com/en/manual/inventory-and-locations/inventory-transfers/barcode-scanner) keeps acceptance separate from rejection. [Lightspeed’s receiving guide](https://retail-support.lightspeedhq.com/hc/en-us/articles/8153229791131-Receiving-items-in-purchase-orders) illustrates scanning and entering a quantity. [Square’s inventory guide](https://squareup.com/help/us/en/article/8249-conduct-full-inventory-counts-with-square-for-retail) distinguishes full and cycle counts. Arabi uses the existing order, receipt and count records for those decisions. A blank count stays unobserved.

| From a ready screen | At 5976a169 | In this draft | What to check |
|---|---|---|---|
| One known packaged item at Sell | 1 product tap or scan | 1 tap or scan, zero extra taps | A, A, B yields two A and one B. One Undo reverses the last eligible scan. Weight and options need a choice. |
| Hold, resume, exact cash on the wide till | 1, 2, 2 taps | 1, 2, 2 taps | Includes Finish. Opening a drawer, selecting a customer, narrow-screen navigation or approval adds steps. |
| Change branch from Products with no edits | 4 actions including recovery | 2 selections | Stay on Products. Verify the new branch and stock before editing. |
| Unknown code during delivery | Leave the picker to register separately | One Add product, enter name and retail price, one Save | Keep 001204, supplier and other lines. Opening stock is zero and cost remains unknown. Enter purchase cost once on the receipt path. |
| Repeat scan on a purchase order | Returned to search | One scan locates the quantity | An order is a plan. Review the quantity before sending. |
| Receive 12 pieces | Manual quantity on the receipt | 12 piece scans **or** one lookup and one quantity entry **or** one explicitly sized case scan | After setting 12 per scan, one scan adds 12. No pack size is inferred. Undo or +1 takes one action. Reject overages before confirm. |
| Count 12 pieces | Repeated increments | 12 scans or one scan and one replacement total | Choose the method. Zero is an observation. Review the variance before posting. |
| Transfer or customer return | Find the row manually | Scan to locate the matching line | Confirm units, quantity, condition and destination in their own controls. Finding a line never dispatches goods or refunds money. |

The [paired journeys](actions.md) measure whole scripts. The new controls above are interaction counts from the tests, not estimates for tasks absent on the baseline. The [branch study](branches.md) describes extra safety steps.

## Reviewing a delivery · مراجعة الاستلام

**لم تُحسب** تعني أن المسحة لم تضف قطعة. أكمل مسح الأصناف السليمة ثم راجع كل رمز. صحّح الرمز أو أعد المحاولة لمسحة واحدة. في الاستلام بلا طلب، يمكن لمن لديه الصلاحية إضافة صنف جديد. استبعد المسحات المتبقية فقط بعد مطابقة العدد مع البضاعة.

**Not counted** groups missed scans by code, reason and entry method. Keep scanning known goods. Retry one observation or correct its code. A failed retry keeps the original count. For direct delivery, authorized staff can register an unknown product. Check the remaining count before choosing **Leave out** for that group. Neither another successful scan nor filling outstanding quantities clears an exception. Review is blocked until the list is empty.

Saving starts with the first meaningful edit, including a successful scan. Reopen the form in the same browser profile with the same company, operator, branch and register. After **Review delivery** creates a purchase draft, open that order and choose **Review delivery** again. Recovery requires the same order revision. Check the supplier, quantities, costs, invoice number and any exceptions. Keep the page open if saving fails. Clearing site data, changing devices or losing browser storage can require a recount. If submission was interrupted, resolve the original request before entering any replacement. A local draft never posts stock.

يبدأ الحفظ من أول تعديل، حتى لو نجحت كل المسحات. ارجع من المتصفح نفسه بالحساب والفرع ونقطة البيع نفسها. إذا أنشأت مسودة طلب شراء، افتح الطلب واختر **مراجعة الاستلام**. راجع المورد والكميات والتكاليف ورقم الفاتورة. إذا تعذّر الحفظ، أبقِ الصفحة مفتوحة. إذا انقطع الاتصال أثناء التأكيد، تحقّق من العملية السابقة قبل بدء استلام جديد.

If another tab changes the same delivery, stop and compare the physical count. **Reload current count** replaces unsaved local edits with the current saved copy. If the original request is still unconfirmed, **Try again** sends its exact details with the same key. Do not enter a second delivery. To abandon an editable count, use **Discard saved count and start over**. Leaving the page preserves the draft.

إذا تغيّر الاستلام في نافذة أخرى، راجع البضاعة قبل تحميل العدّ المحفوظ. سيحلّ محل التعديلات غير المحفوظة. عند انقطاع الردّ اختر **حاول مرة أخرى** لإعادة الطلب نفسه. لا تُدخل الاستلام من جديد.

When enabled and supported, one short pulse means an addition and two pulses mean rejection. Reading a code, locating a line and asking for a weight do not confirm a quantity. Check the displayed count before posting. A UPC-A label has the same bars as the corresponding EAN-13 beginning with zero. The bundled decoder can return 12 digits for both. Code 128 can encode all 13 literally. Compare readers during setup and keep one owner for a physical label.

## Evidence by task

| Task | Observed live, supplied review | Automated fixture | Real hardware | Blocked or pending | Unsupported |
|---|---|---|---|---|---|
| Register, look up, adjust | Catalog entry and bilingual retrieval. 12 entered as ml before correction | [Quantities](../../e2e/product-quantities.spec.ts), [quick creation and receipt](../../e2e/purchase-cost.spec.ts), [adjustment](../../e2e/stock-adjustment.spec.ts) | None | Print and read back bakery SKU | No scale integration tested |
| Receive and bill | Screen review only | AR phone and EN short till. Enter 12 or pick 1 and scan 11, undo and restore. Invoice for ₪24.00 at ₪2.00 each. Zero stock until confirmation, then 12. [Replay and duplicate checks](../../backend/tests/Feature/PurchaseOrderApiTest.php) | None | Supplier delivery with a physical reader | No automatic case inference |
| Sell, correct, refund and hold | Owner sold and refunded ₪1.80. 9 → 7 → 9, zero difference | [Cash proof](financial.md), [queue and payment guard](../../e2e/scanner-guard.spec.ts), [return lookup and assistance](../../src/test/pos-return-scanning.test.tsx). Unknown code keeps the ticket. A cashier can ask a supervisor in person. | None | Windows scanner, till, receipt and drawer | No external help message or offline posting promise |
| Full, cycle and spot counts | Screen review only | [Count scopes and methods](../../src/test/stock-count-workflow.test.tsx), [two clerks and a concurrent sale](../../e2e/stock-counts.spec.ts). Reassignment and stale versions require review. Repeated identical writes recover once. | None | Physical interruption and recount | No shelf location ledger. Select shelf items explicitly. Moving within one stock location has no entry. |
| Transfer, losses and close | Screen review only | [Dispatch and rejects](../../e2e/transfers.spec.ts), [two branches](shop-day.md), [café and bakery](cafe-bakery.md). Track rejected goods until physically returned. Record damage and waste separately. | None | Two physical locations | No automatic ingredient, production batch, lot or expiry deduction |
| Camera, manual and keyboard input | Lookup only | [Four decoded formats in Chromium](../../e2e/camera-scan.spec.ts), [permission and track lifecycle](../../src/components/CameraScan.test.tsx), [guard](../../src/test/scanner-guard.test.ts) | None | iPhone Safari, Android Chrome, USB, Bluetooth and receiver tests in the [field sheet](../studio/field-trial.md) | No sound cue. Visual feedback and switchable vibration where supported. |

**Reconcile independently.** At ₪2 per bottle, order 24, accept 20, reject two and keep two outstanding. The one linked bill is ₪40. Sell three at ₪3.50, restock one return. Expect 18 units worth ₪36, net cash and sales ₪7, cost sold ₪4 and margin ₪3. Receive four at B. A has 14 and B has four. A counts 13, leaving 17 worth ₪34 combined. Neither the transfer nor the shortage changes the sales figures. A separate test sells 0.750 kg from 15 kg at ₪18 cost and ₪28 retail per kg. It leaves 14.250 kg and ₪7.50 margin. See [reloaded documents, balances and CSV](shop-day.md).

## Measuring the scanner

[shop-scanning.spec.ts](../../e2e/shop-scanning.spec.ts) ran against production bundles with a single headless Chromium worker on shared Linux, two CPU cores, disposable Laravel/SQLite fixtures and one timed run per language per revision. The same test driver ran on the baseline. Send F9 and the identifier, alternating Tab and Enter. Measure from the suffix to the first animation frame containing the expected quantity or line count. Time for the whole series includes the driver waiting for each observation. No payment or count approval occurs in this benchmark.

| Task | n per run | 5976a169 p50 / p95 ms | a63a29eb p50 / p95 ms | Total ms, before → after |
|---|---:|---:|---:|---:|
| Count AR | 100 | 28.5 / 36.5 | 27.0 / 35.7 | 7535 → 7178 |
| Count EN | 100 | 27.6 / 42.0 | 30.3 / 34.1 | 7734 → 6584 |
| Ticket AR | 30 | 12.6 / 22.1 | 10.2 / 16.7 | 3678 → 2877 |
| Ticket EN | 30 | 12.0 / 16.1 | 9.2 / 20.6 | 3188 → 2888 |

Thirty identical pieces then 70 alternating scans saved and reopened at 65 and 35. All 30 distinct ticket rows totaled ₪60. No corrections or rejected scans in the successful series. A separate delayed lookup case sends 100 queued scans and preserves newer search text. In an earlier run a frame deadline expired after 40 observations with 35 and 5 visible. The integrated 39-case run completed without retries. English count median and English ticket p95 rose. These samples cannot establish a general speedup.

On the same candidate, desktop WebKit measured AR and EN counts at 47 / 102 and 44 / 82 ms, and ticket lines at 220 / 269 and 219 / 274 ms. Totals were 26605, 16420, 9874 and 9663 ms respectively. Keep that slower feedback on the phone test plan. There is no paired WebKit baseline or physical Safari result. The later cash safeguard concerns unprefixed digits in money fields. These benchmark scans use F9.

Run `CI=1 E2E_WEBKIT=1 npm run test:e2e -- shop-scanning.spec.ts --retries=0 --reporter=list` after [local setup](../LOCAL_DEVELOPMENT.md). For the broader fixture use `CI=1 E2E_WEBKIT=1 npm run test:field`.

## Input and recovery

- Prefer an F9 prefix plus Enter or Tab. A plain keyboard and an unprefixed scanner can produce identical events. Avoid scanning into an amount or PIN field. A sustained eight-digit barcode can resemble cash even at 70 ms per key. The guard leaves ambiguous long integers unconfirmed through reload. For legitimate large cash entries use the on-screen keypad or a decimal amount.
- Open the camera explicitly on a secure origin. It requests video only. Native detection needs EAN-8, EAN-13, UPC-A and Code 128. Otherwise the [local reader](../../src/components/camera/localReader.ts) loads on demand. Frames stay on the device. Keep one barcode in the guide. Three empty frames rearm a held code. This delay does not affect keyboard scans. Use manual entry after denial.
- Keep leading zeros. Compare actual reader output for UPC-A and zero-prefixed EAN-13 before stocking a shop. No automatic aliasing. After interruption, check the original branch, product, unit, amount and pending document before continuing. A changed assignment or a conflicting observation requires a fresh review.
