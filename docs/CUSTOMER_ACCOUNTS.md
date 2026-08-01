# Customer Accounts

## Scope

Roadmap C1 turns the former debt list into a store-scoped customer account
workflow:

- search by name, phone, or email;
- profile editing and reversible archiving;
- optional credit limits and payment terms;
- statements with immutable balance and due-date snapshots;
- FIFO aging and explicit overdue balances;
- linked completed-order history;
- transactional, idempotent debt collection;
- sequential `CP-000001` payment receipts and 80 mm printing.

## Financial Rules

- A debt sale requires an active customer in the selected store.
- `creditLimit = null` means unlimited credit. Zero permits no debt.
- Checkout locks the customer and rejects a sale when the resulting balance
  exceeds the limit. The complete order transaction rolls back.
- Every charge freezes `dueAt` from the customer's terms at sale time.
- Collections apply to the oldest open charge first for aging.
- Aging buckets are current, 1-30, 31-60, and 61+ days overdue.
- Payments cannot exceed the current balance.
- An idempotent payment retry returns the original movement and receipt number.
- Customers with debt or store credit cannot be archived. Archived customers remain readable
  but are excluded from POS customer selection.
- Store credit is a separate customer liability ledger. Refunds issue it,
  checkout redeems it, and voiding a sale restores redeemed credit.
- Store-credit balances cannot become negative. Every movement snapshots the
  resulting balance and remains linked to its order.
- Customer and ledger records are never hard deleted.

## API Surface

- `GET /api/v1/customers?search=&includeArchived=1`
- `POST /api/v1/customers`
- `GET /api/v1/customers/{customerId}`
- `PATCH /api/v1/customers/{customerId}`
- `POST /api/v1/customers/{customerId}/archive`
- `POST /api/v1/customers/{customerId}/restore`
- `GET /api/v1/customers/{customerId}/debts`
- `POST /api/v1/customers/{customerId}/payments`
- `GET /api/v1/customers/total-outstanding`

All endpoints derive the store from the authenticated token. Payment writes
require `Idempotency-Key`.

## Deployment

Deploy migration `2026_07_30_100000_expand_customer_accounts.php` before the
matching frontend. Existing customers become active, retain their balances, use
unlimited credit, and default to immediate terms. Existing movements without a
due date remain current rather than being incorrectly marked overdue.

## Deferred

- Opening-balance import and controlled balance corrections
- Customer identity shared across stores
- SMS/WhatsApp reminders and consent tracking
- Email/PDF statement delivery
- Loyalty points
- Controlled opening store-credit imports and manager adjustments

These require separate contracts and should not be mixed with the debt ledger.
