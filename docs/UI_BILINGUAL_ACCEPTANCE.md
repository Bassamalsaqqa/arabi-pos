# UI And Bilingual Acceptance

Updated: 2026-08-16.

## Automated Coverage

| Concern | Status | Evidence |
|---|---|---|
| Root language and direction | PASS | `I18nProvider` updates `html lang`, `html dir` and body direction |
| Sidebar placement | PASS | Real-API Playwright checks right in Arabic and left in English |
| Western digits | PASS | Shared number/date/money utilities and literal-digit search |
| Direction-aware overlays | PASS | Select, dropdown, toast and receipt direction is propagated |
| Theme application | PASS | Store settings apply global CSS variables |
| Preset colors | PASS | Presets update the live settings draft |
| Native color picker | PASS | Every configurable color exposes `input[type=color]` |
| Manual color entry | PASS | Valid `#RRGGBB` updates preview; invalid partial input is not applied |
| Sidebar colors in light/dark | PASS | Store palette now applies in both color modes |
| Theme persistence | PASS | Real-API browser test saves, reloads, verifies and restores colors |
| Business timezone persistence | PASS | Named settings control saves, reloads and restores through the real API |
| Users, roles and registers | PASS | Bilingual server-driven matrix, responsive tables and real-API register edit lifecycle |
| Theme contrast safety | PASS | Persisted HSL is bounded; runtime foreground correction and preview diagnostics cover configurable pairs |
| Public menu theme | PASS | Store-scoped five-color payload, readable derived foregrounds and shared app icons |
| Responsive root geometry | PASS | Arabic/English dashboard, POS and settings at 375 px and 768 px have no horizontal overflow |

## Manual Target-Device Matrix

Complete each row in both Arabic and English.

| Surface | Desktop Chrome/Edge | Target tablet | Phone |
|---|---|---|---|
| Login, store selection and admin login | PENDING | PENDING | PENDING |
| Sidebar, top bar, menus and dialogs | PENDING | PENDING | PENDING |
| POS cart, modifiers, tender and receipt | PENDING | PENDING | PENDING |
| Catalog and inventory tables/forms | PENDING | PENDING | PENDING |
| Cash, debt, supplier and report workflows | PENDING | PENDING | PENDING |
| Store and platform settings | PENDING | PENDING | PENDING |
| Public menu, modifiers, cart and WhatsApp handoff | PENDING | PENDING | PENDING |

## Acceptance Procedure

1. Toggle Arabic/English without reload and confirm direction changes immediately.
2. Confirm sidebar, menus, arrows, dialog alignment and text truncation mirror.
3. Test 320, 375, 768, 1024 and 1440 CSS-pixel widths with no overlap.
4. Use keyboard-only navigation; verify visible focus, labels and dialog escape.
5. Test light, dark and system modes.
6. Select every theme preset and verify primary/accent/sidebar preview.
7. Set all seven colors with the native picker and manual hex field.
8. Save, reload and log in again; verify identity, logo and colors persist.
9. Set the business timezone and verify sales around local midnight belong to the correct report day.
10. Enter Arabic/Persian digits in every numeric field; verify normalized Western digits.
11. Complete cash, card, debt, hold/resume, refund and close-session workflows.
12. Print Arabic and English 58 mm and 80 mm receipts on target hardware.
13. Record browser, OS, device, printer/scanner model, result and evidence.
14. Scan the public-menu QR on Android and iOS; verify colors, both languages,
    modifiers, totals, table identifier, and the unconfirmed WhatsApp wording.

## Remaining Visual Risks

- Physical device and printer behavior cannot be certified from browser automation.
- Browser/OS font rendering can differ because the release intentionally uses
  operating-system font stacks to avoid an external font-service dependency.
- Browser print margins and cash-drawer pulse depend on the installed driver.
- Some shadcn primitives retain physical positioning internally where geometry is
  intrinsically physical; app-owned layout uses logical direction utilities.
- Physical target-device and assistive-technology sign-off remains manual even
  when responsive browser automation passes.
