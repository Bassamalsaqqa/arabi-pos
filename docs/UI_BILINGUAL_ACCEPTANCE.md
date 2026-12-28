# تجربة المحل · Arabic and English acceptance

**Human and hardware checks pending.** Use a disposable shop and test payments. Start in Arabic, repeat in English. Give the goal without a demo or cashier guide.

## Watch people work

Recruit two owners and three counter staff, including someone 60+ with little technical experience. Ask about their last return, outage, discrepancy, part payment and price import. Everyone tries 1–2, then use matching roles.

1. **بيع تلات شغلات. وحدة انحسبت مرّتين، شيل الزيادة. قديش بترجّعلي؟** Try touch, then scanner. Separately sell one item at ₪3.00, take ₪10.00, expect ₪7.00 change.
2. **هاي فاتورة الأسبوع الماضي. رجّعلي القطعتين، وحدة سليمة ووحدة تالفة.** Verify the discounted refund by payment method and only one unit back for sale.
3. **خلّي فاتورتي عجنب وحاسِب اللي بعدي.** Resume, split including part on account, reprint one marked copy. Verify no second charge.
4. Part-pay a supplier bill, check the balance, collect a customer debt in cash. Close empty (0.00) and nonempty drawers. Trace a discrepancy unaided.
5. **قديش بعنا وقبضنا؟ مين عليه دَين؟ شو قرب يخلص؟** Compare phone and till for the same branch, period and current balances.
6. Platform operator alone creates a test shop, checks plan and renewal, previews an invoice and changes access mid-sale. Verify safe settlement.

Record completion, help, seconds, taps, errors and money/stock differences separately from suggestions. Report actual counts and retests. Require zero money or stock errors and all five completing sale and return unaided after fixes.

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
- Scan menu QR on Android and iOS. Verify colors, languages, modifiers, totals, table and WhatsApp request awaiting merchant confirmation. No sale or stock change.

Log each locale privately with build, role, browser/OS, device, viewport, peripheral models/drivers, steps, outcome, evidence, reviewer and date. Exclude personal data. Record minimum verified hardware and gaps.

## Automated evidence only

For the 2026-12-28 release, all 469 real-API browser cases passed on `65d511a`. In `14c579d`, the health probe began accepting whitespace inside the React root and the public menu controller gained a conditional caching fix. The frontend was unchanged. All 14 menu cases passed again, including Arabic and English menu requests, stale baskets and recovery after a network failure.

Browser checks cannot certify print output, assistive technology or operator success.
