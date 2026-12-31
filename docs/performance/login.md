# Merchant sign-in

[Arabic phone](login-ar-phone.webp) · [English dark mode](login-en-phone.webp) · [Desktop](login-en-desktop.webp) · [200% text](login-en-large.webp)

The company code, username and password stay in the same order. The heading
aligns with the labels, and password help stays next to the form. The separate
admin link still opens `/admin/login`. A short phone can scroll to it.

## Local verification

- Sandboxed Chromium with touch enabled, built assets and synthetic data.
  At 320×568, 390×844 and 1366×768, switch between Arabic and English and
  both color modes. Check 100%, 125% and 200% root font sizes. All 36
  combinations fit horizontally. At 320×568 with default text, the submit
  button ends at 517 px. Enlarged text uses vertical scrolling.
- At default size, axe found no WCAG 2.0 or 2.1 A/AA violations in the
  sign-in region across the 12 combinations. On-screen phone keyboards,
  saved credential autofill and human readability still need field testing.
- Tab between fields, reveal the password, check Remember and press Enter.
  A local delayed 401 produced one request, a busy form and an alert. The
  password was masked again, the username remained and editing cleared the alert.
- At 320×568 in explicit demo mode, sign in with Remember selected in
  Arabic and English. Both sessions reached the till and retained the
  company code and till route on reload. No live server was used.
- The setup tests check field names, autocomplete hints, the password button,
  help and the admin destination in both languages.

## Build cost

Against `5528202b` using the same local production build, Vite reported
1.81 → 2.05 kB gzip for the login chunk and 17.49 → 17.71 kB for shared
CSS. These are individual output sizes. No new fonts, images or packages
are loaded by the page. This initial comparison measured output size only.

## Cold sign-in follow-up

Loading the small merchant form with the entry module removes a second
round of script downloads on anonymous visits. Protected pages and
administrator sign-in remain lazy. The four shared scripts grew by
about 1.5 kB gzip combined on other cold routes. On sign-in, the total
script body fell from 241,532 to 239,979 compressed bytes across seven
requests before and four after.

| Phone locale | Form inserted, median / p95 ms | Fonts ready, median / p95 ms |
| --- | ---: | ---: |
| Arabic | 785.5 / 838 → 693.5 / 700 | 1432 / 1485 → 1350.5 / 1355 |
| English | 771 / 797 → 687 / 717 | 1181.5 / 1209 → 1108 / 1140 |

Compare production remote builds of `da0bd81c` with and without the static
merchant login import. Serve the built files on loopback with gzip for
JS, CSS, SVG and HTML, a successful local health response and SPA fallback
at `/login`. In Chromium use fresh 390×844 contexts with `pos.locale` set,
80 ms latency, 625,000 B/s down and 125,000 B/s up. Alternate build order
for one warmup and six measured pairs per language. From navigation start,
record insertion of `#companyCode` with a MutationObserver, then wait for
the visible input and document.fonts.ready. Sum encodedBodySize for JS.
The p95 is the maximum at this sample size. These measurements exclude
authentication, physical devices and live infrastructure.
