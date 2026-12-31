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

## Public training display

An approved, published sample branch may be designated by the server's
`MENU_SHOWCASE_STORE_ID`. An empty setting designates none. Never infer this
from a URL, plan, display name or tenant status. The normal entitlement, suspension
and publication checks run first. Private practice companies still cannot publish.

GET and POST /check both include boolean `data.simulation`. For true, the server
projects the sample identity and bilingual warning, preserves the palette and
currency, removes store contact and instructions, and returns a null WhatsApp
destination. A preview can be explored outside business hours using the visible catalog. The menu previews
locally with a separate session basket per table. Restart clears that preview.
There is no send, copy, reservation, POS posting or stock change. The new payload
changes the ETag. A pre-upgrade client rejects the missing number on recheck.
Already copied messages and already opened external apps cannot be recalled.

False requires a merchant destination. Every handoff rechecks current details,
including the displayed localized name and fallback. A change requires review.
Only the customer can send a message, and it remains a request until confirmed.

### Separate approval before activation

The release record identifies the public test-store fixture as the intended
display. Its immutable store ID has not been verified here. At a separately
authorized cutover, confirm ownership and the exact branch ID against the
published fixture, set only `MENU_SHOWCASE_STORE_ID=<verified store ULID>` in
private Laravel configuration and rebuild its config cache. Switch API and menu
together. Confirm both responses, QR, old tabs, ETag renewal, social preview
and the simulation monitor before reopening. If identity or mode cannot be
verified, keep the showcase unavailable. Do not roll back to an orderable sample
or convert a tenant. No merchant edits or data migration are required.
