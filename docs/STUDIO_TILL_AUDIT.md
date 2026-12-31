# Studio till trials

12 targeted tests passed in local sandboxed Chromium with synthetic shops and an isolated Laravel SQLite fixture. Both English and Arabic (RTL). Run with `npm run test:e2e -- e2e/returns.spec.ts e2e/till-readability.spec.ts -g 'phone refund at|discounted sale by touch|large till totals'`.

- **Payment layout** — 320×568, 390×844, 568×320, 600×360, 640×360, 768×1024, 1024×576 and 1366×768 at 100%, 125%, 150% and 200% root text. Add a long-name item with Enter, discount it and enter cash before resizing. Check large amounts for clipping, Pay position where present, cash input and completion readiness. Short screens can scroll the tabs away even with large totals.
- **Touch sale** — At 568×320 and 200% text, tap twice at 50, discount 10, verify 90 due, block 50 with 40 short, then tender 100 and verify 10 change, one receipt and drawer balance 90. At 320×568, 600×360 and 640×360 the same payment starts from one 100 item discounted before resizing. Keyboard insets are simulated at 320 and 568 widths.
- **Refund cancellation** — At 320×568 and 200% text, select all of a long-name sale, choose Damaged and check original payments and 90 cash. Enter in the focused note inserts a newline. Check full visibility after scrolling and at least 44×44 CSS pixels for All remaining, disposition, destination, note, Cancel and Confirm. Cancel returns focus to Return, with no refund POST and unchanged drawer totals.

A separate local Chromium extension trial used `chrome.tabs.setZoom` at 200% in both languages. The 1366×768 window reported 683×384 CSS pixels and device pixel ratio 2. Enter added both 50 items. After the 10 discount, 50 was blocked, 100 showed 10 change, and Enter on completion produced one receipt and 90 in the drawer. The temporary extension is outside the regression suite.

Four existing normal-text tests also passed for partly collected debt in both languages. They selected cash or store credit at 390×844, reviewed the split at 320×568 and posted the refund.

Physical keyboards, hardware touch and OS keyboard behavior remain unverified. The follow-up on `f72ab525` extends both 200% scenarios through posting with synthetic cash only.

- After cancellation, reopen the full return, mark it damaged and double-click Confirm. Require a single POST and one linked cash refund of 90.00. The drawer returns to 100.00 and stock stays 399. Confirm full history, no further Return action and focus on the original receipt.
- For two units at 10.00 less 3.00, restock one. Drop the successful reply after the server commits. Check the warning before any payout, retry the same body and key and verify a single 8.50 refund. Drawer 108.50, net sales 8.50 and stock 399. The partially refunded sale still allows a return. Both languages check receipt totals, payment destination and restored focus.
