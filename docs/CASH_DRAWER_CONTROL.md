# Cash Drawer Control Contract

Updated: 2026-07-24.

## Scope

Phase A4 adds one authoritative, append-only drawer journal per cash session.
It covers opening float, cash sales, cash refunds, completed-order void
reversals, cash expenses, cash supplier payments, pay-ins, pay-outs, safe
drops, and corrections.

The journal is operational cash control, not a general ledger. Events cannot be
edited or deleted. Corrections are new signed events with a reason.

## Invariants

- Every event is store and cash-session scoped by authenticated context.
- Expected cash is the sum of signed `cash_drawer_events.amount`.
- Cash-producing domain writes and their drawer event commit in one transaction.
- Source uniqueness prevents duplicate journal entries.
- Manual events require `Idempotency-Key`, a positive amount, and a reason.
- Pay-outs and safe drops are negative; pay-ins are positive.
- Corrections explicitly select `in` or `out`.
- Cashiers require a single-use `cash.adjust` manager grant for manual events.
- Close snapshots counted cash, expected cash, variance, method, denominations,
  variance reason, and approving manager.
- Variance above the configured threshold requires a reason and manager authority.
- Blind close hides expected cash until the session closes.
- Configured stores block close while active held tickets remain.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/cash-sessions/{id}/stats` | Totals; expected cash may be `null` during blind close |
| `GET` | `/api/v1/cash-sessions/{id}/events` | Ordered drawer journal |
| `POST` | `/api/v1/cash-sessions/{id}/events` | Idempotent manual movement |
| `POST` | `/api/v1/cash-sessions/{id}/close` | Direct-total or denomination close |
| `GET` | `/api/v1/cash-sessions/{id}/report` | Final reconciliation and journal |

Manual event body:

```json
{
  "type": "pay_out",
  "amount": 25,
  "reasonCode": "petty_cash",
  "reasonNote": "Cleaning supplies"
}
```

Correction bodies also require `"direction": "in"` or `"out"`.

Denomination close body:

```json
{
  "denominations": [
    { "value": 50, "count": 2 },
    { "value": 20, "count": 1 }
  ],
  "varianceReason": "Count verified twice",
  "notes": "Evening shift"
}
```

## Compatibility And Deployment

`CashDrawerLedger::synchronize()` materializes journal entries for sessions
created before this phase from persisted payments, expenses, and supplier
payments. Source uniqueness makes repeated synchronization safe. New writes
journal synchronously.

Run `php artisan migrate --force` before deploying the matching frontend. The
migration creates `cash_drawer_events` and adds close snapshot columns to
`cash_sessions`. Do not deploy the frontend first.
