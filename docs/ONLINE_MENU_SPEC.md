# Online menu and WhatsApp requests

A QR opens `https://menu.palsync.net/{slug}`. **Only the store can confirm price, availability and delivery.** Opening WhatsApp proves neither sending nor acceptance. Staff enter accepted sales at the POS. Browsing, checking and copying a request create no order, reservation, payment, stock movement or drawer entry.

## Publishing

Owners use `GET` and `PATCH /api/v1/store/online-menu` with `StoreOnlineMenu`. Send the saved `revision` with edits. Reload on a conflicting revision. The private GET exposes `available` even when the plan excludes menus. Laravel checks the active plan’s `onlineMenu` flag (initially Trial and Pro on, Basic off), tenant status and subscription access. Loss of entitlement preserves configuration, blocks edits (403 for plan exclusion, 409 for restricted trading) and hides both public routes (404). Disabled menus, archived stores and suspended tenants give the same 404.

- First enable locks the globally unique slug even after unpublishing. Use 3–60 lowercase ASCII letters or digits with single internal hyphens. See `OnlineMenuController::RESERVED`.
- Enable with a WhatsApp number (8–15 normalized international digits, first nonzero) and at least one of `pickup`, `delivery`, `dine_in`. Set AR/EN default, bilingual notes and five `#RRGGBB` colors. Primary and accent fall back to branch colors.
- `open` and `closed` override `schedule` independently of the drawer. In the menu timezone, start up to four intervals per weekday, inclusive open and exclusive close. Overnight hours carry into the next day, even if empty. Reject equal endpoints and overlaps, including Sunday into Monday.

## Public requests

[PublicMenuController](../backend/app/Http/Controllers/Api/PublicMenuController.php) serves anonymous requests under `/api/v1/public/menu/{slug}` with a shared 60/minute IP limit.

1. GET revalidates via ETag (`public, no-cache`, 304 on match). It exposes contact, theme, availability and nonempty active visible categories with active visible products, POS prices, units and modifiers. Omit sold-out items and tracked stock below one. Keep catalog keys public and exclude tenant/store IDs, costs, stock counts, SKU/barcode, settings and staff data.
2. Before WhatsApp or copy, POST to `/check` under that slug with `{"lines":[{"key":"<product ULID>","quantity":2}]}`. Send 1–30 lines of 1–99 whole units. The read-only response (`no-store`) includes the requested catalog subset and `unavailable` keys after summing quantities across option variants.
3. [The menu client](../menu/src/RequestSheet.tsx) rechecks service, recipient, currency, names, units, prices and modifier limits against fresh data. Stop on errors, closure or unresolved changes. Keep the session basket for review. Each table has a separate basket. Visits without a table keep their own basket. Compose in Arabic RTL or English LTR with Western digits. Use the table code from a QR such as `?table=A-2` only for dine-in (1–20 ASCII letters, digits or hyphens). Offer manual copy when the message exceeds 3,500 characters or the encoded `wa.me` URL exceeds 8,000.

## Release checks

`npm run build:hostinger-shared` packages the separate [menu app](../menu/src/menuApi.ts) in `menu_public_html/` with shared icons, same-origin Laravel `/api` and [escaped crawler previews](../deploy/hostinger-shared/menu-social.php). One HTTPS host serves all slugs. Check `OnlineMenuApiTest`, [editor](../e2e/menu-editor.spec.ts) and [customer](../e2e/menu.spec.ts) flows, then verify general and table QR handoff on actual Android and iOS phones.
