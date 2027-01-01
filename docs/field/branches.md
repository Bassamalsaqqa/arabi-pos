# Branch switching and drawer checks

## What changed

Choose the current branch and then the destination. The branch selector is also on the phone identity strip. Products stays on Products. A new branch gets its own store settings, permissions and query client. The switch clears search parameters, record links, fragments and history state before the next page reads data. A staff member who loses permission to view the page lands on Receipts if allowed. Direct access checks still use the existing route permissions.

A change of branch waits for an active write or scan to finish. Recorded payments and pending sales or holds still use the original recovery journal and block a switch. Unpaid baskets stay scoped to their original branch and register. A failed selection leaves the current editor mounted. Cancel the warning to return to an inline editor. Settings, open stock counts and purchase or transfer forms can require an extra confirmation even without edits. Products and other modal editors already keep the switcher out of reach.

Sell still requires an open session and an active register where configured. The dashboard has one opening action when the drawer is closed. Its second drawer prompt now shows sales before returns. Opening is unavailable during a trading pause. Only owners see billing reminders. Review and upcoming renewal or trial dates use a neutral notice. Payment due, grace and paused trading use stronger emphasis. All operators still see a pause, the retry control and any practice label.

## Reproduction

Build the baseline at `5976a169` and the candidate separately with `VITE_APP_ENV=test VITE_API_MODE=mock npm run build`. Use a fresh browser context for each run. Start the built app on Products with the synthetic owner `u_ak_owner` at `store_1` in `t_abu_khalaf`. Use `pos.currentUserId`, `pos.currentStoreId` and `pos.currentTenantId` in local storage. Set `pos.locale` to `en` or `ar`. Both drawers are closed. Wait for BEV-001 and the fonts. Start counting pointer downs, key downs, wheel events and focus arrivals. Select Market Branch from the header. If Sell interrupts, choose Cancel and Products. Stop when RTL-100 is visible.

| Chromium 151, 1366 × 768 | Pointer actions | Keys | Wheel events | Focus arrivals | Drawer prompts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline, EN and AR | 4 | 0 | 0 | 5 | 1 |
| Candidate, EN and AR | 2 | 0 | 0 | 3 | 0 |

Each run made one simulated branch selection. The baseline waited for Sell and the drawer dialog, then for the destination catalog. The candidate waited only for the destination catalog after selection. No deliberate pauses, failed selections or wrong clicks in these runs. This is a scripted action comparison. Host load and simulated network latency make it unsuitable for speed claims.

At the same size, the baseline branch line used 192 px for 251 px of English text or 210 px of Arabic text including the tagline. The candidate gives the branch its own bold line and moves the tagline beside the company. The test register “Ramallah Market Front Counter” had 144 px for 240 px of text and RAM-FRONT-01 had 64 px for 118 px. Both fit on separate lines in the candidate. The complete names remain available when space is limited.

Delay the Products chunk by 950 ms and activate Products from the rail while Sell is still loading. Count insertions of the opening amount field with a mutation observer. The baseline inserted it once before navigation completed. The candidate inserted it zero times. On the dashboard, count buttons whose accessible name includes “Open cash session” after the summary loads. The count fell from two to one.

## Verification scope

The production and mock builds, TypeScript and lint checks passed. Across the focused runs, 226 Vitest cases in eight files and 14 Chromium cases in four specs passed. Chromium used one worker. Eleven browser cases needed separate runs after host thread exhaustion, including one Arabic register case where the local drawer response missed the five-second assertion deadline. It passed in isolation with the same deadline. The branch test file passed after separating the immediate till unmount check from the first catalog import.

The branch tests cover initial selection, stale product links and selections, changed permissions, cancellation, failed selection and retry, unpaid drafts, counted cash and failed ticket storage. Notice tests simulate the owner, manager and cashier roles and check practice and restricted access. They exercise presentation only. The backend continues to determine access and deadlines.

The browser tests use synthetic stores in a private Laravel SQLite fixture. In Products, select all items, switch branches, refresh and use the keyboard to return. The destination catalog should be empty, the original selection cleared and the drawer endpoint untouched. The startup test holds the drawer response and Products module separately so the old till must disappear while the new page is still loading.

The responsive checks used mock data in Chromium and WebKit at 320 × 568, 390 × 844, 568 × 320, 768 × 1024, 1024 × 600, 1024 × 768, 1366 × 768 and 1920 × 1080. Each size covered English in light mode and a switch to Arabic in dark mode, with reduced motion. Neither the document nor the identity strip overflowed horizontally at normal or 200% root text size. The branch control was at least 44 px high. Arabic touch emulation at all four narrower sizes took two taps with no keys, scrolling or drawer prompt. Both engines preserved the Settings edit after cancellation and switched to the destination settings after confirmation.

Real browser zoom, physical devices, software keyboards, assistive technology and hardware peripherals remain outside these checks. The scope excludes deployment, live data and the wider release suite.
