# تجربة المحل · Arabic and English acceptance

**Human and hardware checks pending.** Use a disposable shop and test payments. Start in Arabic, repeat in English. Give the goal without a demo or cashier guide.

## Watch people work

Recruit two owners and three counter staff, including someone aged 65+ with little technical experience. Run a separate session with the platform operator. Ask about their last return, outage, discrepancy, part payment and price import. Everyone tries 1–2, then use matching roles.

1. **بيع تلات شغلات. وحدة انحسبت مرّتين، شيل الزيادة. قديش بترجّعلي؟** Try touch, then scanner. Separately sell one item at ₪3.00, take ₪10.00, expect ₪7.00 change.
2. **هاي فاتورة الأسبوع الماضي. رجّعلي القطعتين، وحدة سليمة ووحدة تالفة.** Verify the discounted refund by payment method and only one unit back for sale.
3. **خلّي فاتورتي عجنب وحاسِب اللي بعدي.** Resume, split including part on account, reprint one marked copy. Verify no second charge.
4. Part-pay a supplier bill, check the balance, collect a customer debt in cash. Close empty (0.00) and nonempty drawers. Trace a discrepancy unaided.
5. **قديش بعنا وقبضنا؟ مين عليه دَين؟ شو قرب يخلص؟** Compare phone and till for the same branch, period and current balances.
6. Platform operator alone creates a test shop, checks plan and renewal, previews an invoice and changes access mid-sale. Verify safe settlement.

Record the first attempt and each retest separately. Log completion, help, seconds, taps, errors and money or stock differences. Keep suggestions separate. Require zero money or stock errors and all five completing sale and return unaided after fixes.

### Short phone checkout

Repeat the ₪3 sale at 360×390 with 125% text and 568×320 in landscape. Use the operator's normal reading distance and give no hints. Ask what is due and how much change to give. Watch which control they choose first, whether they can read both amounts, and where repeated wording or extra taps slow them down. Record any missed touch or hidden action. Count taps to the receipt separately from time spent waiting for it.

At 200% text, repeat in both languages at 320 × 568, 568 × 320 and 640 × 360 with the phone’s normal keyboard. Use a disposable ₪100 item with a ₪10 discount and no tax. Enter ₪50, check the ₪40 shortage and verify that completion is blocked. Correct the entry to ₪100, dismiss the keyboard and check that the cashier can read ₪90 due, ₪100 received and ₪10 change together while tapping Complete sale. Check for a single receipt and a ₪90 increase in expected drawer cash. Record any obscured amount, unexpected movement or repeated scrolling.

On a fresh ticket, ask them to correct a mistaken ₪10 entry before taking payment. After they clear the field, check that they can distinguish the ₪3 due from the previous ₪10. Cancel the confirmation and verify the ticket is intact. Correct the entry, then check for one sale, one stock deduction and the right drawer total. Record any point where they think cash should be handed back twice.

## Devices · P means pending in both languages

| Surface | Desktop Chrome/Edge | Target tablet | Phone |
|---|---|---|---|
| Login, store choice, separate admin login | P | P | P |
| Sidebar, top bar, menus, dialogs | P | P | P |
| POS, cart, modifiers, payment, receipt | P | P | P |
| Catalog and inventory forms/tables | P | P | P |
| Drawer, debt, suppliers, reports | P | P | P |
| Store and platform settings | P | P | P |
| Public menu, modifiers, cart, WhatsApp | P | P | P |

- Switch AR/EN without reload. Check mirrored sidebar, arrows, overlays, truncation and system fonts. Try keyboard only, focus, screen reader labels, F2/F8, safe Escape, reduced motion, rotation, software keyboard, large text and 125/150/200% zoom.
- Test every route on phone and desktop, including 320, 375, 768, 1024 and 1440 CSS px. Repeat `e2e/counter.spec.ts` sizes with 30 lines, long names, missing pictures, unavailable stock, modifiers, credit and approval. Require reachable payment, visible change and no clipping, overlap or sideways scroll. Target 44×44 px controls and 3 wide-screen or 4 phone taps for exact cash.
- Check light/dark/system, every preset, seven colors by picker and hex, invalid hex, preview, contrast and sidebar. Save, reload, sign in again. Verify identity, logo, colors, timezone and local midnight reports. Try Arabic/Persian digits in every numeric field. Both `١٫٠٥` and `۱٫۰۵` must display 1.05 as money.
- Configure the scanner to send `F9` before the code and `Enter` after it. Unprefixed scans can look like valid amounts or PINs. Run 20 rapid scans on Windows with Arabic keyboard and 2D wedge. Preserve order and leading zeros. Keep scans out of cash, PIN and notes. Print AR/EN on 58 mm and 80 mm paper. Inspect margins, shaping, cut, paper-out, cancel, retry, A4/PDF, drawer pulse and any supplied label printer.
- Test actual terminal ILS, approval, decline, timeout, wrong currency, refund, reference and batch. Disconnect after submission, reload, reconnect and follow [cashier recovery](PILOT_RUNBOOK.md). Verify one receipt and one stock movement.
- Scan menu QR on Android and iOS. Verify colors, languages, modifiers, totals and table. On the showcase check the bilingual warning and restart without sending. On a disposable merchant menu intercept WhatsApp and verify the request awaits merchant confirmation. No sale or stock change.

Log each locale privately with build, role, browser/OS, device, viewport, peripheral models/drivers, steps, outcome, evidence, reviewer and date. Exclude personal data. Record minimum verified hardware and gaps.

## Automated evidence only

[Studio verification](PRODUCTION_CHECKLIST.md#studio-private-practice--2026-12-30) covers the [bilingual checkout at 200%](studio/README.md#payment-at-200-text), enlarged amounts, long tickets and recovery. The [reviewed browser suite](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52627649085/job/162857914343) passed 794 cases without retries. These tests used simulated touch and keyboard conditions. Leave the device matrix pending until an observer records actual trials.

[Hosted verification on `a95a696`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52411340140/job/162123860054) passed 749/749 browser cases with no retries or skips reported. On the same application code at `a36ee05`, both production builds, lint, typecheck, 85 focused Vitest cases and 61 Node tests passed. Local Chromium passed 62 cases without retries, including all four [Arabic and English receipt copies](../e2e/receipt-legibility.spec.ts) at 58 and 80 mm while Hebron and UTC were on different dates.

The 62 included 22 supplemental bilingual probes with isolated Laravel data. Delayed branch settings had previously shown the wrong date on the expense list and reversal dialog. Both now waited for the correct timezone. The probes also covered report entries, supplier payments, receipt timestamps, midnight and month rollover, and opening debt dates on resume. After a count was saved, we dropped its reply, crossed midnight and simulated a 403 or 429 on retry. Closing the dialog, reloading and reopening preserved the original name and key. Each replay left one count in the database.

[Hosted verification on `0985e21`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52378088261/job/162011219317) passed all 749 real-API browser cases with zero flaky results. Chromium covered [Pay at 320×390 with 125% text](../e2e/counter.spec.ts) before and after cash selection and with F9 feedback. Chromium and WebKit checked [keypad stability](../e2e/keypad.spec.ts) as the decimal warning cleared in Arabic and English.

On `a6a4590`, [Arabic and English editor checks](../e2e/product-unit-cost.spec.ts) and supplemental Chromium checks at 320 px used Laravel and disposable SQLite. A stale save preserved the newer purchase amount and quantity even when both costs displayed ₪0.67. After review, changing kg to pieces cleared the old ratio. The API, database and reopened editor agreed for ₪0.67, zero and unknown. Separately verify a concurrent change of sale unit on the combined revision.

[Earlier hosted verification on `27062d7`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52336239064) passed 637 Chromium cases and a [51-case WebKit keypad subset](../playwright.config.ts) without retries or skips. Coverage includes phone keypad rotation, short category labels at 180% text and Arabic and English search hints clear of the controls.

Supplemental browser input checks in both languages preserved ₪10 received and ₪7 change after scanning into the cash field. The warning stayed visible, Note remained reachable and F2 returned focus to search. When a pause left two plausible cash amounts, checkout required an explicit choice. Eight deliberate reviewed sales each produced one order, one stock movement and one drawer entry. Physical scanner and printer checks remain open.

All 475 real-API browser cases passed on `84b64f1` without retries. Coverage includes a rejected ₪3 sale after ₪10 received, reopening a cash return, splitting a ₪20 return between ₪8 cash and ₪12 debt, interrupted checkouts, admin deadlines and menu revalidation.

Browser checks cannot certify print output, assistive technology or operator success.

Use the [bilingual field sheet](studio/field-trial.md) for the next observed session. Browser automation cannot complete these rows.
