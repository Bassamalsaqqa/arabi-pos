# Online Menu And WhatsApp Handoff

Status: deployed and production-smoke-tested, including per-store appearance
and shared app icons. The owner completed an initial
physical menu test; broader Android/iOS device acceptance remains an
operational release check.

## Product Boundary

The MVP is a public online menu with a WhatsApp handoff. It is not confirmed online ordering:

1. Customer scans a QR and browses a bilingual menu.
2. Customer builds a session-only cart with modifiers.
3. The app opens WhatsApp with a formatted request.
4. The request is not confirmed until the store replies.
5. Staff records a confirmed purchase through normal POS checkout.

The menu does not create POS orders, move stock, affect cash sessions, accept payment, reserve inventory, or claim that a WhatsApp message was sent. There is no `menu_orders` table in MVP.

## Commercial Entitlement

Online Menu is an explicit platform-plan capability named `onlineMenu`. Trial and Pro include it by default; Basic does not. System administrators can change the capability on any plan from Admin > Plans. Owner configuration and anonymous public access are both enforced by Laravel, not only hidden in the frontend. Removing entitlement returns public 404 and blocks changes without deleting menu configuration; restoring entitlement restores the existing menu.

## URL And Hosting

- Canonical URL: `https://menu.palsync.net/{slug}`.
- One Hostinger subdomain and SSL certificate are configured manually once.
- Store onboarding after that is data-only; no per-store DNS or deployment.
- `/api` on the menu host routes to the same Laravel application, keeping the menu same-origin and avoiding broad CORS permissions.
- Per-store subdomains, custom domains, wildcard DNS, and VPS routing are deferred.

## Data Contract

`store_online_menus` owns public-menu configuration:

- `store_id` unique and tenant-derived through authenticated settings endpoints.
- globally unique URL-safe `slug`; immutable after first publish through normal owner APIs.
- `enabled`, `whatsapp_number` in E.164 format, `default_locale`, `timezone`.
- `service_modes`: any of `pickup`, `delivery`, `dine_in`.
- bilingual menu and ordering notes.
- store-specific appearance: primary, accent, page background, card surface, and text colors.
- weekly schedule plus `schedule`, `open`, or `closed` availability override.
- zero to four non-overlapping intervals per day; an empty day is closed.
- `published_at` and timestamps.

Categories and products add `menu_visible` and `menu_sort_order`. Existing POS price remains authoritative; no separate menu price exists in MVP.

## API

Authenticated owner endpoints:

```text
GET   /api/v1/store/online-menu
PATCH /api/v1/store/online-menu
```

Public endpoint:

```text
GET /api/v1/public/menu/{slug}
```

The public endpoint returns only public store identity/theme, availability, service modes, visible active categories, visible active/non-sold-out products, and modifier selection data. It never returns store/tenant IDs, cost, margin, stock quantity, SKU/barcode, internal settings, user/session data, or audit data.

Disabled menus, archived stores, and inactive/suspended tenants return the same JSON 404. Public traffic is independently rate-limited and responses use short cache/ETag semantics.

## Availability

Menu availability is independent of POS cash sessions. It is calculated from store timezone, weekly schedule, and manual override. `open` and `closed` force the state; `schedule` follows configured intervals. The public response includes a customer-safe status and next informational note, never register/session state.

## Frontend

A lightweight second Vite entry is built from `menu/`. It includes only public-menu API access, localization/direction, Western-digit formatting, catalog browsing, modifiers, session cart, and WhatsApp composition. It does not import POS auth, React Query business mutations, admin routes, or cash/inventory providers.

Owner Store Settings includes menu configuration, store-scoped color pickers with hex inputs and live preview, publish controls, public URL, QR preview/download, and optional table QR (`?table=N`). Product/category screens expose menu visibility and ordering controls. The menu build copies the canonical main-app favicon, SVG icon, app icon, and manifest so both hosts share product identity.

Social crawlers receive escaped, store-specific title, description, canonical
URL, locale and shared preview-image metadata from the lightweight `social.php`
wrapper. Normal customers continue to receive the static SPA. The wrapper has a
short timeout and generic fallback so API trouble cannot expose an error page.

Customer-facing wording uses “Continue on WhatsApp” and always states that the request is not confirmed until the store replies.

## Validation And Limits

- Slug: lowercase ASCII letters, digits, and hyphens; 3-60 characters; reserved names rejected.
- WhatsApp: E.164 digits, stored without a leading `+` for `wa.me` composition.
- Table identifier: optional, 1-20 safe letters/digits/hyphen.
- Cart: maximum 30 lines, quantity 1-99, message length capped before redirect.
- Modifier required/min/max rules enforced in the menu UI; API values remain authoritative.
- Product image URLs are rendered defensively; no HTML from notes/descriptions is interpreted.
- Menu colors must be six-digit hex values. Public action/header foregrounds are derived for readable contrast.

## Delivery Plan

1. Schema, models, public payload service, owner API, rate limiter, and backend tests.
2. Owner controls, catalog visibility, slug publication protection, and QR download.
3. Lightweight bilingual menu, cart, modifiers, availability, and WhatsApp handoff.
4. Hostinger package/routing, local and production verification, documentation, commit, and deployment.

## Acceptance

- Backend tests prove anonymous access, disabled/suspended 404 behavior, field allow-listing, slug immutability, schedule/override behavior, and cross-store isolation.
- Arabic RTL and English LTR use Western digits on phone layouts.
- Required modifiers, cart totals, table QR, message encoding, closed menu, API failure, and WhatsApp fallback are tested.
- Full existing frontend, Laravel, and Playwright gates remain green.
- Physical phone QR-to-WhatsApp testing remains a release gate after deployment.

## Implementation Record

- Laravel migration/model/controllers implement owner configuration and the anonymous allow-listed menu payload.
- Store Settings provides publication, WhatsApp, locale, availability, service-mode, schedule, note, QR download, and table-QR controls.
- Store Settings supports closed days, split shifts, bilingual ordering instructions, and a plan-upgrade state.
- Category and product dialogs provide explicit public-menu visibility switches.
- `menu/` is a separate Vite app with Arabic RTL, English LTR, Western digits, product/modifier selection, bounded session cart, availability blocking, and WhatsApp request composition.
- `npm run build:hostinger-shared` builds both `public_html/` and `menu_public_html/` packages plus the shared Laravel backend.
- No online order record, payment, stock reservation, or implied confirmation was introduced.

Production evidence: both migrations completed; API/database health is `ok`; `test-store` is published under the Pro showcase tenant; Trial/Basic/Pro entitlement defaults resolve as enabled/disabled/enabled; internal acceptance categories are excluded; unpublished or unentitled menus return JSON 404. Remaining operational evidence is broader QR-to-WhatsApp acceptance on supported Android and iOS devices.
