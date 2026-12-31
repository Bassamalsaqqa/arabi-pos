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
are loaded by the page. No timing improvement is claimed.
