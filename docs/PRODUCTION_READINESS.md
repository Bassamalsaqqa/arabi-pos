# Production readiness

Use test stores for internal acceptance. A client-data pilot requires every pre-pilot gate in the [release checklist](PRODUCTION_CHECKLIST.md). Wider onboarding requires [seven consecutive reconciled operating days](PILOT_RUNBOOK.md) and owner sign-off.

## Runtime

The Hostinger package targets `https://pos.palsync.net/` and `https://menu.palsync.net/{slug}`. Both use same-origin `/api/v1`. The web server invokes Laravel 12 per request outside the web roots. MySQL is authoritative. `QUEUE_CONNECTION=sync` requires no worker or persistent Node service. Production builds exclude demo services and fail closed if the API is unavailable.

Sanctum identifies the merchant, tenant and selected branch. Laravel enforces staff roles, register access and operation-specific approvals. Branch switches replace the token. Platform administrators sign in separately.

## Business rules

- **Till.** Open a shift, scan items, select modifiers, hold or resume a ticket and split cash, card, debt or store credit. The server calculates totals in minor units and posts payment, stock and account changes together. Only one register can claim a held ticket at a time.
- **Returns.** Sale snapshots preserve seller, item, price and cost details. The server quotes partial refunds using the original discount and prior returns. Voids and exchanges retain links to the sale. The audit records print requests. Verify delivery on paper.
- **Stock and accounts.** Import opening stock for new tracked items only. Record changes through movements, counts, receiving, supplier returns and transfers. Kilograms and liters allow three decimal places. Use shift reports, CSV postings and control totals to reconcile cash, customer accounts, supplier bills and expenses.
- **Dates and billing.** Choose currency before the first posting. Branch reports use local calendar days over UTC timestamps. Platform subscriptions use Asia/Hebron and agreed monthly or yearly terms. Invoices and collections are manual. A subscription restriction pauses new trade while allowing limited recovery and closing. Account suspension blocks access.
- **Optional services.** Plans can include a [menu](ONLINE_MENU_SPEC.md) that rechecks availability before composing a WhatsApp request. Staff confirm requests and ring up sales separately. Owner questions require store opt-in and server permission (`POS_OWNER_QUESTIONS`). Laravel reads branch sales, refunds, drawer, low stock and debtor counts without exposing customer details, changing records or calling a model provider.

## Operating limits

Sales require connectivity. There is no offline queue. Staff operate card terminals separately and confirm the outcome in POS. Printing uses the browser and OS driver. Enter final selling prices. There is no tax calculation, fiscal certification or electronic invoicing.

See [domain workflows](DOMAIN_WORKFLOWS.md), the [API contract](API_CONTRACT.md) and [roadmap](ROADMAP.md) for procedures and remaining decisions.
