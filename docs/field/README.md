# Field audit · مراجعة الاستخدام

**Supervised demonstrations only · للتجربة بإشراف فقط**

This draft builds on [5976a169](https://github.com/Bassamalsaqqa/arabi-pos/commit/5976a169a90247eb19338ec3573d3df9445dda72). No accounts, company records, menus, subscriptions or balances were changed on the hosted installation. All new posting evidence uses disposable fixtures. Results for the installed release are recorded separately in the [production checklist](../PRODUCTION_CHECKLIST.md).

Application revision [c07d9842](https://github.com/Bassamalsaqqa/arabi-pos/commit/c07d9842a099786e291fa4b7bc2ddd09424bcbd2). Check the draft PR for CI on the evidence revision. [Checkout timing](scan-profile.md) · [Remaining acceptance checks](acceptance-gaps.md)

[Workflow matrix](coverage.md) · [Control index](surfaces.md) · [Measured actions](actions.md) · [Short successful paths](short-paths.md) · [153-product day](busy-day.md) · [Delivery and scanning](store-workflows.md) · [Physical worksheet](../studio/field-trial.md)

## Receiving and profit follow-up

[Interruption checks and reconciliation](durability.md) · [الربح بعد الخسائر والمصروفات](screens/profit-ar.png) · [Profit after losses and expenses](screens/profit-en.png)

The receiving form saves clean scans as well as exceptions. Recovery depends on browser storage and the original identity. The [153-product API exercise](busy-day.md) and [150-product browser exercise](durability.md) cover different fixtures. Both use synthetic inventory.

## At the counter

- **Opening stock** starts in the sale unit. For a new litre product, entering 12 means 12 L. The form also shows 12000 ml. Switching the entry unit converts the number. Changing the product to a different sale unit requires reviewing the values. A three-litre alert means 3000 ml. The same rule applies to kg and g.
- Write quantities without thousands separators. Use `١٢٫٥` or `12.5`. Ambiguous grouping such as `١٢،٠٠٠` is rejected in typed quantities and import columns. Prices remain limited to two decimals. A negative price has its own explanation.
- If another operator changes the sale unit after a stock adjustment or bulk preview opens, close the rejected preview, check the new unit and enter the intended amount again. If a reply is **unconfirmed**, recover the original movement before starting another. Earlier pending documents keep their original payload. A pre-upgrade document lacking a unit cannot detect a unit-only change.
- Posted refunds remain in recent activity and full reports. The dashboard leaves space for actionable discrepancies, including negative stock. The [merchant return tests](merchant-refresh.md) cover a late older response. A continuously open merchant screen still needs a return or refresh to observe another session’s changes.
- A simulated menu offers **Add to preview** and **Preview basket**. It cannot dispatch or copy a request. Ordinary merchants retain their own branding and handoff. Practice companies cannot publish a real ordering destination.

## دليل سريع للتجربة

اختر اللتر أو الكيلو أولًا. اكتب ١٢ لزيت الزيتون أو ١٥ للتمر. راجع الكمية المقابلة بالمل أو بالغرام. اكتب ٣ لحد التنبيه. لا تضع فواصل بين الآلاف. إذا تغيّرت الوحدة، أغلق النافذة وراجع المنتج قبل إعادة الإدخال. إذا لم يتأكّد الحفظ، تحقّق من الحركة نفسها قبل تسجيل أي حركة جديدة.

تظهر المرتجعات المكتملة في سجل العمليات. تحقّق من المبيعات والمخزون بعد الرجوع إلى الصفحة. في القائمة التجريبية اختر «أضف للمعاينة» ثم «معاينة السلة». لن يُرسل طلب.

## Visual checks

The [default palette measurements](contrast.md) cover 27 pairs in both themes. No merchant colors were reset. The initial 320 × 568 screenshot exposed a partially visible alert field above the footer. The regression now checks that the full focused field and its converted quantity remain visible. These captures use synthetic data on `4941437a`.

| إدخال الكمية · Stock entry | اختيار الصنف · Preview | مراجعة السلة · Review |
|---|---|---|
| ![Arabic 12 L and 3 L threshold](screens/opening-ar.png) | ![Arabic coffee options and add to preview](screens/menu-practice-picker-ar.png) | ![Local English basket review and restart](screens/menu-practice-preview-en.png) |
| [English stock entry](screens/opening-en.png) | [Arabic preview landing](screens/menu-practice-ar.png) | No recipient, order or stock movement |

## Shop floor · يوم في المحل

| Workflow | Arabic | English |
|---|---|---|
| Switch branch without opening the drawer | [المنتجات](screens/branch-products-ar.png) | [Products](screens/branch-products-en.png) |
| Receive without a prior order, 12 pieces for ₪24 | [استلام بلا طلب](screens/delivery-ar.png) | [Review invoice](screens/delivery-en.png) |
| Stop an over-receipt | [مراجعة الكمية](screens/receiving-ar.png) | [Accepted quantity](screens/receiving-en.png) |
| Review missed scans at 150% text | [مراجعة الرموز](screens/delivery-exceptions-ar.png) | [Blocked confirmation](screens/delivery-exceptions-en.png) |
| Scan each piece at 200% text | [عدّ القطع](screens/each-ar.png) | [Piece count](screens/each-en.png) |
| Enter a total at 200% text | [العدد الفعلي](screens/total-ar.png) | [Counted quantity](screens/total-en.png) |
| Scan and count | [الكاميرا](screens/camera-ar.png) · [الجرد](screens/count-ar.png) | [Instructions and evidence](store-workflows.md) |
| Review stock history and download CSV | [سجل الحركة](screens/movements-ar.png) | [History](screens/movements-en.png) |
| Check a ticket and change | [٣٢٠ × ٥٦٨](screens/ticket-ar-320x568.png) | [1024 × 600](screens/ticket-en-1024x600.png) |
| Check the focused conversion at 200% Chromium zoom | [الكمية والتنبيه](screens/zoom-ar.png) | [Quantity and alert](screens/zoom-en.png) |

The gallery uses the branch workflow at `0a54c28f`, the original count at `44108d5c`, receipt review at `474d7dbf` and checkout at `a63a29eb`. The zoom check used the browser zoom control through a test extension at `5db32f62`. A 1366 px window became 683 CSS pixels at device pixel ratio 2. It exposed a hidden conversion when the whole dialog scrolled. Both languages passed after the correction. The [rotation test](../../e2e/field-audit.spec.ts) separately changes root text size at eight viewport sizes. Browser recordings and synthetic camera frames do not verify phones or peripherals.

### Busy receiving and stock counts

The updated delivery and camera images use synthetic desktop WebKit at phone dimensions. The receiving cases cover repeated unknown codes, registration, corrections, bulk fill, retry, an overage, reload, explicit exclusion and the final posted quantity. The camera cases use a generated video stream. They check multiple labels, a stationary label, removal and re-presentation, four formats, zoomed controls and shutdown. The enlarged count tests save the value 8 and reload it. The 12 delivery, four camera and four count cases passed with retries off across Chromium and desktop WebKit in Arabic and English. These are focused runs. See [delivery and scanner limits](store-workflows.md) for hardware checks.

### One swipe to review a refund · مراجعة المرتجع

After adding receipt scanning, a single swipe on a 320 × 568 screen left the English refund method [behind the action bar](screens/refund-en-320-before.png) at `e9d42bef`. At `06c75ae7` the amount shares the product heading when space permits. The [Arabic](screens/refund-ar-320.png) and [English](screens/refund-en-320.png) captures show the disposition, reason, method, amount and both actions after the same swipe.

The [Chromium test](../../e2e/catalog.spec.ts) sold 150 g from 3 kg, returned 25 g for ₪0.50 and checked the receipt and stock of 2.875 kg. It still requires the reason and method to fit together. This was a simulated touch gesture.

### Android keyboard check

In Chrome on an Android API 35 emulator, selecting litres and tapping 1 then 2 on the numeric keyboard showed 12000 ml. A second trial showed that the keyboard could hide both actions under a focused 3 L alert. The [before](screens/android-before.png) and [after](screens/android-after.png) images show that 3000 ml, Cancel and Save now fit together. Save is correctly disabled on this incomplete form. These are raw 720 × 1520 emulator captures using the Arabic mock catalog. No product was posted from this device.

The after image shows the normal-height fix before adding the fallback for especially short keyboards. [Product regressions](../../e2e/product-quantities.spec.ts) simulate a keyboard on a 320 × 568 viewport in both languages. At 358 visible pixels the field, conversion and actions must be unobscured. At 180 px with a wrapped duplicate-code warning the full form must scroll to Cancel without enabling Save. No physical handset, iOS simulator or optical scanner was available for this pass.

## Evidence and limits

See [acceptance gaps](acceptance-gaps.md) for separate operational checks. The [catalog test](../../e2e/catalog.spec.ts) downloads the owner’s movement CSV in both languages and checks that recording 125 g of damage then 125 g of waste leaves 125 g and zero respectively.

- [From order to shortage](shop-day.md) traces one item through a sale, restocked refund, two branches and a count. The final 17 pieces were worth ₪34 and the till retained ₪7. [Prepared food and bread](cafe-bakery.md) covers retained cost on untracked returns and separate damage and waste.
- [Branch switching](branches.md) and [action counts](actions.md) separate the clean two-action path from guarded changes. [Scanner measurements](store-workflows.md) include slower results, input limitations and the checks required on the actual equipment.

- [Independent cent and quantity reconciliation](financial.md) covers both measured products, three returns totalling ₪2.99 and the ₪1.80 cash sale and reversal. It also distinguishes database assertions from screen and device checks.
- [Operator counts and invitations](admin.md) explains how previously loaded usage is marked during a refresh. Plan limits here are advisory. A setup URL is a sign-in shortcut. Send a custom username privately and the password separately. Use a fresh practice company per prospect. Preserve the guided demonstration company without training transactions.
- [Classification and Arabic labels](legacy.md) describes read-only impact assessment and a separate approval path. The original company's marker, terms, totals, and historical source of question marks are unverified. The presence of a showcase or a plan label cannot establish them. New bilingual labels survive storage and CSV export. Literal question marks do not identify the missing letters.
- [Search and sign-in profile](profile.md) separates rendering, authentication and a usable ticket. The earlier five-second stall remains open for field measurement. No app-wide percentage follows from these runs.

## Follow-up after `49add706`

Local AR/EN checks passed with retries disabled. These suites overlap.

- 12 receiving and stock cases covered exceptions and recovery. Four enlarged count cases checked the saved quantity after reload.
- Six credit cases checked keyboard navigation and restricted access. Four movement cases checked waste and transfers. Two additional cases read owner CSVs from both branches.
- Independent review found that a 15-second camera timeout could offer a second scan while a product lookup was still pending. A 16-second regression reproduced it. The decoder timer now pauses during admission and reopening waits for the result. Both focused suites passed all 56 tests.
- The [integrated scan runs](scan-profile.md) repeated camera and checkout cases in Chromium and WebKit. See the [busy day](busy-day.md) for separate API and concurrency evidence.

## Earlier verification through `49add706`

| Local check | Evidence and scope |
|---|---|
| Laravel on SQLite | 613 passed, 17,423 assertions. The 75 skipped cases require MySQL. The later scanner and keyboard work changed no Laravel code. |
| Payment and inventory | 372 tests in six focused suites. The later product editor check passed 36 tests in three suites. Do not sum these as a full run. |
| Browser with retries disabled | 39 checks for receiving, scanning, counting and transfers at `a63a29eb`. 31 checks at `92c759db` covering key timing, merchant and platform updates, rotation and menu handoff. Eight AR/EN product cases on Chromium and WebKit at `94c3d8fc`. |
| Refund and duplication follow-up | 78 focused unit tests and 11 Chromium cases passed. After removing diagnostic measurements, the Arabic copy test and both measured return cases each passed twice with retries disabled. The copy test targets the barcode textbox separately from the camera button and still requires a blank code and opening stock. |
| Independent review | Review found that a steady unprefixed EAN-8 could settle as cash and that very short keyboard views could lose form controls. The corrected cases check reload, saved tender, unchanged order count, focus, conflicts and cancellation. |
| Test timing | Two requested 70 ms keyboard pauses arrived at 81 and 84.9 ms in an earlier run. A third missed its 120 ms interval by over 30 ms. One ticket retained a prior line during setup. The browser clock now drives the requested pauses and actual idle timers together. The fixture waits for the catalog and verifies removal before adding the sale item. Untimed bursts still use normal browser timing. |

Use CI on the draft head for full-suite results, skips and retries. Local groups overlap. No physical acceptance follows from a CI pass.

## Before real use

Keep [physical trials](../studio/field-trial.md) pending for two owners, three cashiers including one aged 65 or older, and a separate operator. Include actual Android and iOS keyboards, assistive technology, glare, Windows till, scanner, Arabic 58 and 80 mm printing, cutter, drawer, sandbox terminal, QR and fallback counter. Record help, errors, elapsed time and discrepancies. Never distribute an owner login.

Also outstanding are independent continuous monitoring with delivered alerts to both responders, scheduled encrypted off-site retention and restore evidence, setup credential rotation, replacement of the previously shared test password by the owner and separate Figma revocation confirmation. Confirm merchant data, branch, prices, roles, subscriptions and opening balances, and obtain local approval of payment methods, receipts, tax, privacy and retention. Follow the [pilot runbook](../PILOT_RUNBOOK.md) only under separate authorization. Seven consecutive reconciled trading days remain a gate for broader onboarding.
