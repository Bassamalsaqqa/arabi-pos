# Arabi POS Studio review

This gallery compares the baseline at `42956428d3755e9ed371feae69a663b83aad5ada` with the Studio redesign. The 200% touch checkout uses `7f805b77`. Search and measured returns use `b3853131`. The 30-line tickets and enlarged amounts use `329bb420062f`. The six checkout comparisons in each language and busy catalogs use `1bcc9eb47753`. Other comparison panels use `28d684445d36`. All shops, staff, menus, payments and stock movements shown here are disposable local fixtures. No migration or deployment is included.

[Touch checkout and navigation](#touch-checkout-and-navigation) · [Busy supermarket and restaurant](#busy-tills-and-payment-recovery) · [Enlarged monetary amounts](#enlarged-amounts) · [Cash recovery](#browser-checks-after-the-first-hosted-run) · [Remaining acceptance work](#review-and-remaining-work)

## Visual comparison

Read each image from left to right. The first panel shows main, the second shows the redesign and the last highlights pixel differences in lime. Open an image at full size to inspect type and amounts. The panels keep native pixel dimensions. The comparison uses the largest absolute RGB channel difference per pixel, magnified three times before WebP compression. Timestamps, generated shop codes and rendering differences also affect the result. Color changes alone do not establish task success.

![Arabic checkout before, after and difference](comparisons/ar-cash.webp)

| Screen | Arabic · 1366 × 768 | English · 390 × 844 |
| --- | --- | --- |
| /pos | [Desktop](comparisons/ar-pos.webp) | [Phone](comparisons/en-pos.webp) |
| Cash entered | [Desktop](comparisons/ar-cash.webp) | [Phone](comparisons/en-cash.webp) |
| Confirmed receipt | [Desktop](comparisons/ar-receipt.webp) | [Phone](comparisons/en-receipt.webp) |
| Numeric keypad | [Desktop](comparisons/ar-keypad.webp) | [Phone](comparisons/en-keypad.webp) |
| Held sales | [Desktop](comparisons/ar-holds.webp) | [Phone](comparisons/en-holds.webp) |
| Session recovery | [Desktop](comparisons/ar-reconnect.webp) | [Phone](comparisons/en-reconnect.webp) |
| /orders | [Desktop](comparisons/ar-orders.webp) | [Phone](comparisons/en-orders.webp) |
| /cash-sessions | [Desktop](comparisons/ar-cash-sessions.webp) | [Phone](comparisons/en-cash-sessions.webp) |
| / | [Desktop](comparisons/ar-today.webp) | [Phone](comparisons/en-today.webp) |
| /reports | [Desktop](comparisons/ar-reports.webp) | [Phone](comparisons/en-reports.webp) |
| /products | [Desktop](comparisons/ar-products.webp) | [Phone](comparisons/en-products.webp) |
| /categories | [Desktop](comparisons/ar-categories.webp) | [Phone](comparisons/en-categories.webp) |
| /modifiers | [Desktop](comparisons/ar-modifiers.webp) | [Phone](comparisons/en-modifiers.webp) |
| /stock-counts | [Desktop](comparisons/ar-stock-counts.webp) | [Phone](comparisons/en-stock-counts.webp) |
| /inventory-transfers | [Desktop](comparisons/ar-inventory-transfers.webp) | [Phone](comparisons/en-inventory-transfers.webp) |
| /purchase-orders | [Desktop](comparisons/ar-purchase-orders.webp) | [Phone](comparisons/en-purchase-orders.webp) |
| /expenses | [Desktop](comparisons/ar-expenses.webp) | [Phone](comparisons/en-expenses.webp) |
| /supplier-bills | [Desktop](comparisons/ar-supplier-bills.webp) | [Phone](comparisons/en-supplier-bills.webp) |
| /customer-debts | [Desktop](comparisons/ar-customer-debts.webp) | [Phone](comparisons/en-customer-debts.webp) |
| /users | [Desktop](comparisons/ar-users.webp) | [Phone](comparisons/en-users.webp) |
| /settings | [Desktop](comparisons/ar-settings.webp) | [Phone](comparisons/en-settings.webp) |
| /login | [Desktop](comparisons/ar-login.webp) | [Phone](comparisons/en-login.webp) |
| /select-store | [Desktop](comparisons/ar-select-store.webp) | [Phone](comparisons/en-select-store.webp) |
| Unknown route | [Desktop](comparisons/ar-unknown.webp) | [Phone](comparisons/en-unknown.webp) |
| /admin/login | [Desktop](comparisons/ar-admin-login.webp) | [Phone](comparisons/en-admin-login.webp) |
| /admin | [Desktop](comparisons/ar-admin.webp) | [Phone](comparisons/en-admin.webp) |
| /admin/tenants | [Desktop](comparisons/ar-admin-tenants.webp) | [Phone](comparisons/en-admin-tenants.webp) |
| /admin/plans | [Desktop](comparisons/ar-admin-plans.webp) | [Phone](comparisons/en-admin-plans.webp) |
| /admin/subscriptions | [Desktop](comparisons/ar-admin-subscriptions.webp) | [Phone](comparisons/en-admin-subscriptions.webp) |
| /admin/invoices | [Desktop](comparisons/ar-admin-invoices.webp) | [Phone](comparisons/en-admin-invoices.webp) |
| /admin/settings | [Desktop](comparisons/ar-admin-settings.webp) | [Phone](comparisons/en-admin-settings.webp) |
| /admin/audit | [Desktop](comparisons/ar-admin-audit.webp) | [Phone](comparisons/en-admin-audit.webp) |
| Public menu | [Desktop](comparisons/ar-menu.webp) | [Phone](comparisons/en-menu.webp) |

## Busy tills and payment recovery

The [busy till test](../../e2e/busy-till.spec.ts) creates two separate shops with the local Laravel API. Each has 1,000 imported pack or catering variants, plus ten barcode items in a featured category. Eight have local product photos, one returns HTTP 404 and one has no image URL. The count in the category strip shows the full catalog. Only the featured category is open in these pictures.

| Workflow | Desktop · 1440 × 900 | Dark tablet · 1024 × 768 | Dark phone · 390 × 844 | Phone ticket |
| --- | --- | --- | --- | --- |
| Supermarket · English | [Grid and ticket](busy/supermarket-desktop.webp) | [Tablet](busy/supermarket-1024.webp) | [Catalog](busy/supermarket-390.webp) | [40 lines](busy/supermarket-ticket.webp) |
| Restaurant · Arabic | [Grid and ticket](busy/restaurant-desktop.webp) | [Tablet](busy/restaurant-1024.webp) | [Catalog](busy/restaurant-390.webp) | [40 lines](busy/restaurant-ticket.webp) |

![Restaurant with a populated ticket and Arabic product cards](busy/restaurant-desktop.webp)

The supermarket received 50 F9-prefixed keyboard scans. The restaurant used a required roast choice with a ₪0.75 surcharge and 49 scans. The test sends each sequence without programmed delays, including a code from the end of the import and ten repeats of one item. Each 40-line ticket produced one receipt. Expected drawer cash matched sales at ₪331.00 and ₪331.75 respectively. The repeated item fell from 100 units to 89 in each shop. These are functional checks of simulated keyboard input. Scanner optics, device speed and physical key timing still need a hardware trial.

The [rejection test](../../e2e/checkout-stock.spec.ts) also covers a race in which a sale fails and the item is restocked before the till receives the response. The cashier sees the rejection with the original tender intact. No order posts until the cashier tries again. A lost reply follows the separate uncertain-payment path. After a confirmed stock rejection and interrupted cash return, the [Arabic](recovery/cash-reload-ar.png) and [English](recovery/cash-reload-en.png) dialogs ask whether the cash was already handed back.

## Touch checkout and navigation

The [checkout tests](../../e2e/till-readability.spec.ts) use disposable local shops in Chromium and WebKit. The ordinary sale starts with a ₪100.00 item. Its ₪10.00 discount has a separate row above the ₪90.00 due. Before cash entry the summary shows ₪90.00 once. Receiving ₪50.00 leaves ₪40.00 outstanding and keeps Finish disabled. Receiving ₪100.00 gives ₪10.00 change.

An independent reviewer flagged a possible shift when the shortage caption replaces the change caption. At 600 × 360 in English with 200% text, the input moved by 40 pixels and Finish moved by 41. The browser now checks their positions across all three states. The result area now reserves the height of the longer caption in the active language. The test checks that the whole Finish button is visible and unobstructed at nine points, then taps its center. Each sale must produce one receipt and increase expected drawer cash by exactly ₪90.00. After scrolling, the operator header must remain in view and the page must stay within the viewport. Chromium uses touch swipes when needed. WebKit uses a wheel scroll because Playwright lacks a WebKit swipe API. Both use touch events for the final tap.

### Restored payments and long tickets

The [browser job on `c3cb8b78`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52567668897/job/162651312150) had 786 passes and four failures. Both languages exposed the same scrolling problem on a 30-line ticket. At 1024 × 576, the hidden Edit labels positioned themselves relative to the outer ticket, outside the list that scrolls. The list now contains those labels. The [counter test](../../e2e/counter.spec.ts) checks the full payment controls through rotation and verifies the ₪90.75 receipt with ₪9.25 change. See the [Arabic](busy/reflow-ar-1024x576.webp) and [English](busy/reflow-en-1024x576.webp) tickets at the affected size.

In both browsers, English Pay moved by about three pixels at 320 × 568 and 125% text when Products changed into an icon. The till now keeps the Products label visible and reserves space for it. On narrow screens and tickets of ₪10,000 or more, the ticket gets a separate row below Products and Pay. The [restore test](../../e2e/keypad.spec.ts) compares the entire Pay button before the tap, while the store loads and after it returns. The English phone case also switches from the system font to the application font. The [amount and touch checks](../../e2e/till-readability.spec.ts) compare the button before and after opening payment with both large and ordinary totals.

On `329bb420` the focused local run passed 44 of 46 cases. The English 640 × 360 Chromium sale and Arabic 568 × 320 WebKit restore timed out during heavy host memory pressure. The first trace ended before the final tap. The second stalled during initial page setup. Each case then passed on its own with the same build, assertions and timeouts. All runs disabled automatic retries. The hosted suite remains the full cross-check.

### Payment at 200% text

In the [previous English landscape view](https://github.com/Bassamalsaqqa/arabi-pos/blob/1940261a/docs/studio/busy/finish-chromium-en-640.webp), reaching Complete sale took the amount due and change out of view. On a short screen the tabs now scroll away. At completion, check the ₪90 due, ₪100 received and ₪10 change together. The short English cash shortcut reads “Exact” and keeps “Exact amount” as its accessible name.

At 568 × 320 the test starts in the catalog and taps a ₪50 item twice. On the other screens it uses one ₪100 item. The test simulates a software keyboard by reducing the visual viewport by 150 pixels in landscape at 568 × 320 and 230 pixels in portrait at 320 × 568. It checks cash focus and visibility, restores the viewport, and checks the figures again at completion. Physical keyboards, viewport panning and safe areas still need the [device trials](../UI_BILINGUAL_ACCEPTANCE.md).

The first three captures per row use Chromium. The final capture uses WebKit at two device pixels per CSS pixel. The viewport sizes are in CSS pixels.

| Language and viewport | Before entry | Change | Finish in Chromium | Finish in WebKit |
| --- | --- | --- | --- | --- |
| Arabic · 320 × 568 | [Due](busy/untouched-ar-320.webp) | [Change](busy/sale-chromium-ar-320.webp) | [Tap](busy/finish-chromium-ar-320.webp) | [Tap](busy/finish-webkit-ar-320.webp) |
| Arabic · 568 × 320 | [Due](busy/untouched-ar-568.webp) | [Change](busy/sale-chromium-ar-568.webp) | [Tap](busy/finish-chromium-ar-568.webp) | [Tap](busy/finish-webkit-ar-568.webp) |
| Arabic · 600 × 360 | [Due](busy/untouched-ar-600.webp) | [Change](busy/sale-chromium-ar-600.webp) | [Tap](busy/finish-chromium-ar-600.webp) | [Tap](busy/finish-webkit-ar-600.webp) |
| Arabic · 640 × 360 | [Due](busy/untouched-ar-640.webp) | [Change](busy/sale-chromium-ar-640.webp) | [Tap](busy/finish-chromium-ar-640.webp) | [Tap](busy/finish-webkit-ar-640.webp) |
| English · 320 × 568 | [Due](busy/untouched-en-320.webp) | [Change](busy/sale-chromium-en-320.webp) | [Tap](busy/finish-chromium-en-320.webp) | [Tap](busy/finish-webkit-en-320.webp) |
| English · 568 × 320 | [Due](busy/untouched-en-568.webp) | [Change](busy/sale-chromium-en-568.webp) | [Tap](busy/finish-chromium-en-568.webp) | [Tap](busy/finish-webkit-en-568.webp) |
| English · 600 × 360 | [Due](busy/untouched-en-600.webp) | [Change](busy/sale-chromium-en-600.webp) | [Tap](busy/finish-chromium-en-600.webp) | [Tap](busy/finish-webkit-en-600.webp) |
| English · 640 × 360 | [Due](busy/untouched-en-640.webp) | [Change](busy/sale-chromium-en-640.webp) | [Tap](busy/finish-chromium-en-640.webp) | [Tap](busy/finish-webkit-en-640.webp) |

### Search and navigation

Both engines exercise Arabic and English at 100%, 112%, 125%, 150% and 200% text in each viewport. Checks cover whole words, touch targets, the category name and count, keyboard focus, the empty magnifier, a filled field, clearing and opening the barcode dialog. The desktop rail scrolls vertically when its labels need more room. These filled search examples use 200% text. The desktop amount examples below show the empty field.

| Language | 1366 × 768 | 640 × 360 | 320 × 568 |
| --- | --- | --- | --- |
| Arabic | [Desktop](busy/catalog-ar-1366.webp) | [Landscape](busy/catalog-ar-640.webp) | [Portrait](busy/catalog-ar-320.webp) |
| English | [Desktop](busy/catalog-en-1366.webp) | [Landscape](busy/catalog-en-640.webp) | [Portrait](busy/catalog-en-320.webp) |

At 640 × 360 with 200% Arabic text, [the WebKit run on `3708bee2`](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52606559608/job/162785664256) clipped 0.47 CSS pixels from the search field. The scrolling pane now leaves room for the focus outline on fractional rail widths. Compare the full field and both actions in [Arabic](busy/catalog-webkit-ar-640.webp) and [English](busy/catalog-webkit-en-640.webp) in WebKit.

### Measured returns on a small phone

In that run the Arabic return passed only on retry. A fast fling could leave the reason above the visible portion of the form. The [return test](../../e2e/catalog.spec.ts) now uses one timed touch drag over the same 80% of the form, with a pause before lifting. It checks that the reason and refund method are entirely visible together and both actions remain reachable. The small sheet keeps the receipt reference together and leaves more room for the selections.

| 320 × 568 | Enter 25 g | After one swipe |
| --- | --- | --- |
| Arabic | [Quantity](busy/return-kg-ar.webp) | [Reason and method](busy/refund-ar-320.webp) |
| English | [Quantity](busy/return-kg-en.webp) | [Reason and method](busy/refund-en-320.webp) |

The test sells 150 g at ₪20.00/kg from an initial 3 kg, then returns 25 g to stock. It checks the 0.025 kg request, −₪0.50 credit, 25 g receipt and 2.875 kg final stock. All amounts and stock movements use disposable data.

## Enlarged amounts

The [browser test](../../e2e/till-readability.spec.ts) enters a ₪5,678,901,234.25 item, a ₪123,456,789.89 line discount and ₪9,000,000,000.00 received. The remaining price is ₪5,555,444,444.36 and the change is ₪3,444,555,555.64. Chromium and WebKit measure text ranges for splitting and horizontal clipping, check the input's scrollable width and verify the payment action remains enabled. The extreme amount is never posted. At the largest sizes a cashier can scroll the payment area vertically. The main views show the totals. Separate landscape views show the full tender in the input. The test changes root text size while keeping the CSS viewport fixed.

| CSS viewport | Arabic 125% | Arabic 150% | Arabic 200% | English 125% | English 150% | English 200% |
| --- | --- | --- | --- | --- | --- | --- |
| 1366 × 768 | [125%](busy/money-ar-1366-125.webp) | [150%](busy/money-ar-1366-150.webp) | [200%](busy/money-ar-1366-200.webp) | [125%](busy/money-en-1366-125.webp) | [150%](busy/money-en-1366-150.webp) | [200%](busy/money-en-1366-200.webp) |
| 768 × 1024 | [125%](busy/money-ar-768-125.webp) | [150%](busy/money-ar-768-150.webp) | [200%](busy/money-ar-768-200.webp) | [125%](busy/money-en-768-125.webp) | [150%](busy/money-en-768-150.webp) | [200%](busy/money-en-768-200.webp) |
| 640 × 360 | [125%](busy/money-ar-640-125.webp) | [150%](busy/money-ar-640-150.webp) | [200%](busy/money-ar-640-200.webp) | [125%](busy/money-en-640-125.webp) | [150%](busy/money-en-640-150.webp) | [200%](busy/money-en-640-200.webp) |
| 390 × 844 | [125%](busy/money-ar-390-125.webp) | [150%](busy/money-ar-390-150.webp) | [200%](busy/money-ar-390-200.webp) | [125%](busy/money-en-390-125.webp) | [150%](busy/money-en-390-150.webp) | [200%](busy/money-en-390-200.webp) |
| 320 × 568 | [125%](busy/money-ar-320-125.webp) | [150%](busy/money-ar-320-150.webp) | [200%](busy/money-ar-320-200.webp) | [125%](busy/money-en-320-125.webp) | [150%](busy/money-en-320-150.webp) | [200%](busy/money-en-320-200.webp) |

Landscape cash entry at 640 × 360

- Arabic · [125%](busy/entry-ar-640-125.webp) · [150%](busy/entry-ar-640-150.webp) · [200%](busy/entry-ar-640-200.webp)
- English · [125%](busy/entry-en-640-125.webp) · [150%](busy/entry-en-640-150.webp) · [200%](busy/entry-en-640-200.webp)

## Refinement review

A separate audit covered merchant, sign-in, platform and public menu screens. The changes give optional sections a consistent open or closed indicator, expose invalid credit terms when collapsed and restore dialog descriptions for screen readers. The platform dashboard keeps collection amounts and their drill-downs in Billing. The public menu treats a sole service mode as information and adds a category picker only when its index overflows.

Two independent reviewers examined the integrated changes through `a2fbc37e` and the available browser evidence. The follow-up restores access to the signed-in operator after rotation, preserves the rejection message during a rapid restock, corrects a 13–15 px cash-input overflow at 640 × 360 and uses the sticky category bar’s measured height for both navigation and highlighting. The tests reproduce these cases with the normal production builds and a local API. A broken thumbnail now leaves a compact quantity badge beside the product information.

An earlier hosted run at [16a8b379](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52538863716) passed all 764 browser cases without retries after the reduced-motion correction. See the PR for the latest CI result.

## Earlier workflow evidence

- A plain item, exact cash and completion took three taps on desktop. A phone added one tap to open the ticket. The matched cash example used ₪10.00 for ₪4.00 due. The ticket and confirmed receipt both showed ₪6.00 change.
- The 30-line dark ticket retained modifiers and the entered cash through 12 viewport sizes plus five smaller zoom-equivalent layouts in each language. The final receipt showed ₪90.75 with ₪9.25 change. Keyboard and touch checks covered scanner focus, numeric keypad, F2, F4, F8 and F9, 125% type, rotation and reduced motion.
- The damaged-item test kept a ₪5.00 discounted unit separate from a ₪10.00 regular unit. After approval, hold and resume, it simulated a lost response on ₪6.00 card plus ₪9.00 cash. The test checked the recorded request identity, receipt recovery, reprint, both returns and stock. Cash corrections included a failed write, reload, a one-cent handback and a second tab.
- Route tests covered merchant, operator and public destinations with language changes. Additional checks exercised restricted navigation, session recovery, staff changes, custom color preview and restoration, and receipt layouts at 58 and 80 mm. The public menu tests covered service choice, price and availability changes, loss of connectivity, 30 long basket lines and clipboard failure. No order was sent outside the fixture.
- Local results across development and focused reruns comprised 199 distinct passing Chromium cases in 21 browser specs. This count uses the latest result per spec and test title. It is not a single run of the entire release matrix. The separate evidence harness is excluded.
- TypeScript, lint, 1,288 Vitest cases and 63 Node tests passed. Laravel on SQLite passed 571 tests with 14,267 assertions and 74 database-specific skips. Pint passed for the changed PHP default. Both remote builds, the explicit demo build and local shared-host package assembly were exercised. See PR checks for the independent hosted runs.

## Browser checks after the first hosted run

[The hosted run at e2380ee](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52520836039) passed the frontend, Laravel and MySQL jobs. Its browser job reported 747 passes, 16 failures and one flaky result. The local follow-up exercised all failed and flaky cases with retries disabled. The first group passed 23 cases across Chromium and WebKit. After independent review, nine Chromium cases checked the revised scan behavior, practice setup by touch and both cashier resize sequences. Three repeated cases are included in those nine. The latest hosted result belongs to the current PR head.

- The ticket now puts the full cash handback and its confirmation action together ahead of disabled tender controls. Rejection, cancel, reload and confirmed return left zero orders and zero expected cash. The resize test waits for the till to finish changing panes.
- The stock-count scanner and the count stay visible after eight scans. The test also checks the quantity during save, review after another sale and a final stock balance of seven. Review of the first fix caught a hidden focus indicator.
- Browser checks covered CSV file selection at 150% type, measured quantities through partial refund, full category and supplier filter targets, accessible branch switching during a transfer, and WebKit language changes during phone rotation. Practice setup now activates the displayed sample button with the keyboard or touch and verifies the underlying value.
- The paired gallery above has been refreshed. The historical timing samples predate this follow-up. The captures below show the revised recovery and count flows at 320 × 568.

| Workflow | Arabic | English |
| --- | --- | --- |
| Rejected sale, ₪10.00 to return | [Cash action](recovery/last-unit-phone-ar.png) | [Cash action](recovery/last-unit-phone-en.png) |
| Eight scans, before saving | [Scanner and count](recovery/count-ar.png) | [Scanner and count](recovery/count-en-320.png) |

### Reduced motion and cash focus

[All four jobs passed on d6d3bd9](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52531737302), but three of the 764 browser cases required retries to focus the cash field. With reduced motion enabled, a global transition duration caused a layout change after the field first appeared. Across 24 local desktop and tablet probes at 125% type, the field moved down 68 pixels in Chromium and 49.5 or 56 pixels in WebKit. That displaced its center outside the 60-pixel field.

The rotation test now taps the center recorded at first appearance. It reproduced the miss on both engines before the fix. Disabling transitions under reduced motion kept the target usable. All 28 local rotation and restored-payment cases passed with retries disabled, including the original ticket, receipt and cash-balance checks. Independent review found no application dependency on transition completion.

## Timings and output sizes at the original comparison revision

The performance sample compares `4295642` with `a5d437a`. It predates the final visual pass. No speed improvement is claimed for the new build.

Chromium 151.0.7922.34 on one Linux worker, English, 1366 × 768, five-item market catalog, one operator, open drawer, local Laravel and SQLite. Each build received 12 fresh browser contexts, each followed by a warm navigation. Timings include Playwright dispatch and visibility checks. Readiness includes font loading. The modal measurement follows a warm-up. Scanner timing starts at Enter. The final three rows start at the same click. Nearest-rank p95 is the maximum in this small sample. Treat tail changes as observations, not predictions for a shop terminal.

| Milliseconds | Before p50 | Before p95 | After p50 | After p95 |
| --- | ---: | ---: | ---: | ---: |
| Cold till | 516 | 623 | 523 | 580 |
| Warm navigation | 385 | 429 | 386 | 406 |
| Search for Soda | 52 | 114 | 48 | 63 |
| Open held sales with F4 | 45 | 97 | 42 | 53 |
| Scanner Enter to line | 40 | 75 | 37 | 49 |
| Complete to request | 53 | 88 | 52 | 58 |
| Complete to successful response headers | 88 | 156 | 85 | 91 |
| Complete to visible receipt | 140 | 216 | 138 | 144 |

| Full output, KiB | POS before | POS after | Menu before | Menu after |
| --- | ---: | ---: | ---: | ---: |
| JS | 514.7 | 533.9 | 55.7 | 58.8 |
| CSS | 18.1 | 21.4 | 3.4 | 5.5 |
| Fonts | 98.6 | 352.4 | 98.6 | 352.4 |
| Images | 5173.4 | 4558.3 | 133.9 | 156.6 |

The cold median increased by 7 ms and warm by 1 ms. Search, scanning and receipt medians were slightly lower. These small differences do not establish a speed improvement. Output sizes sum individual gzip level 9 files by extension across each entire build, including lazy routes and static images. They are not per-page transfer totals. The six local typefaces in WOFF2 cost more than the previous variable font. Removing the sign-in photograph reduced POS image bytes. The separate menu also carries the new type and icon assets. Slow networks and large catalogs need additional profiling.

### Reproduction

Copy [the capture spec](studio.spec.ts.txt) into an isolated checkout as `e2e/studio.spec.ts` on each revision with matching npm, Composer and Chromium installations. Create a separate empty output directory per revision, set `POS_EVIDENCE_DIR` to its absolute path, then run the following on each revision with the repository's disposable test runner.

```sh
E2E_BUILD=1 npm run test:e2e -- studio.spec --workers=1 --retries=0
```

To capture the larger catalogs, amount matrix and recovery states, use the same environment on the revision under test and run the following.

```sh
E2E_BUILD=1 E2E_WEBKIT=1 npm run test:e2e -- counter.spec keypad.spec busy-till.spec till-readability.spec checkout-stock.spec stock-counts.spec --workers=1 --retries=0
```

The runner creates a separate database and loopback origins. The capture script uses synthetic products and the local API. Delete the temporary spec from the checkout after the run. [Raw timing samples](timings.json) retain the browser version and measurements without session data.

## Review and remaining work

Two independent read-only reviews at `3d33b53` covered transaction presentation, authorization, checkout, menu and responsive behavior. Follow-up changes preserve product codes on broken thumbnails, keep focus on the active grid or list button, eliminate false positive bars for zero sales, and use actual payment data when no hourly series is available. Browser findings also led to a narrower menu grid, a scrollable platform form above the dock, revised compact payment controls and better spacing for seven-digit report amounts.

A third reviewer examined the integrated checkout and regression changes through `a5d437a`. Two findings led to a follow-up included in the refreshed captures. Short screens now keep the running total under the ticket label on both Products and Ticket. Selected controls use the text color for their inset keyboard focus outline. Price-review tests now check the entire changed amount in each pane at 568 × 320 and 360 × 390 at 125% type in both languages. Layout tests check the selected button's computed outline and keyboard focus. An initial fix shifted Pay during restore at enlarged type. Reserving both lines keeps the target steady. All 20 affected Chromium cases passed on `fa72768`.

The existing ledger, eligibility, role and recovery rules take precedence over prototype shortcuts. Stored shop presets stay authoritative. The platform and merchant scopes remain separate. Only fresh or unconfigured themes default to Arabi. No demonstration credentials or fictional data were added to remote mode.

The paired captures cover 33 views per language. They do not exhaust every overlay, empty, denied, failed or loading state, role, preset, system theme, browser or zoom combination. High contrast, a production-size catalog of unique photographs and full reconciliation of every ledger scenario remain outside the local sample. Hosted MySQL and WebKit results belong to the PR checks. Physical scanner bursts, glare, soft keyboards, Arabic font rendering on paper, printer errors and cutters, cash drawer pulses, real terminal outcomes, Android and iOS QR handling and assistive technology remain unverified. The planned two owners, three cashiers including an older participant, and a separate platform operator have not been observed. Follow [the bilingual acceptance protocol](../UI_BILINGUAL_ACCEPTANCE.md) before release. This draft stops before merge and deployment.
