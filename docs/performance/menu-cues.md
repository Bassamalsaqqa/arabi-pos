# Public menu tile cues

Compared production menu builds against `da0bd81c` with Vite menu bundles `index-H9vlmlL0.js` and `index-DIDI0de7.js` in one sandboxed headless Chromium worker. Used the large-catalog test fixture (24 × 40, required single choice on every fifth item, local 1 px image responses). Arabic 390 × 844, reduced motion, fresh contexts, one warmup pair and five alternating measured pairs. Wall times include two animation frames after navigation to first tile and fonts ready, layout button clicks, or Clear after a zero-match query. Style time is CDP RecalcStyleDuration.

| Median ms | Wall before | Wall after | Style before | Style after |
| --- | ---: | ---: | ---: | ---: |
| Mount | 1187 | 981 | 234 | 197 |
| Grid to list | 382 | 307 | 203 | 124 |
| List to grid | 363 | 311 | 170 | 137 |
| Clear to 960 | 590 | 433 | 155 | 109 |

Combining decorative strokes reduced document elements from 14,097 to 10,833. All products stayed mounted while changing layout. Clear restored 960 buttons and input focus. Clear and return to grid were faster in all five pairs. Mount and switching to list were faster in four and three pairs respectively. Most savings came from script and style recalculation. Isolated median layout time rose for list (83 to 94 ms) and Clear (151 to 156 ms). No isolated paint or physical-device measurements.

Arabic 320 × 844 and English 1280 × 844 matched baseline document height and all category offsets in both layouts, with zero horizontal overflow. Touch category picker selection focused category 15, updated aria-current and held the heading at 67.7–68.6 px below the viewport top (bar bottom 60.4 px) across samples 250 ms apart. Tab reached the first item, Enter opened its dialog and Escape restored focus. Candidate list views had zero axe WCAG 2.0/2.1 A/AA and 2.2 AA violations in both locales. First-tile screenshot differences were confined to the icon in both English layouts and Arabic list. The Arabic grid screenshot also differed outside the icon in the final run, despite matching category geometry. An earlier pair showed only icon differences there. Pixel parity remains unverified.
