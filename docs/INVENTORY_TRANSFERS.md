# Inventory Transfers

## Scope

Inventory transfers move stock between two branches of the same tenant without
treating the movement as a sale or purchase. The workflow is intentionally
small: draft, dispatch, destination receipt, and history.

## Lifecycle

| Status | Meaning | Allowed action |
| --- | --- | --- |
| `draft` | Editable request; no stock effect | edit, send, cancel |
| `sent` | Source stock removed and entirely in transit | destination receipt |
| `partially_received` | Some stock received; remainder still in transit | destination receipt |
| `received` | Every sent unit received | read only |
| `cancelled` | Draft abandoned before dispatch | read only |

Sent transfers cannot be cancelled. This prevents silent disappearance of
in-transit stock. A future reversal workflow must explicitly receive or return
stock instead of rewriting transfer history.

## Catalog Matching

The source line snapshots product name, SKU, barcode, unit, quantity, and cost.
The destination product is resolved inside the same tenant:

1. active case-insensitive SKU match;
2. active exact barcode match when SKU did not match.

Both products must be stock tracked. Drafts show unmatched lines, but dispatch
is blocked until every line has an active destination match. Matching is
revalidated under transaction at dispatch, so stale frontend state cannot send
to an invalid destination product.

## Inventory And Cost

- Dispatch posts `transfer_out` and immediately decreases source stock.
- Dispatched quantity is the authoritative in-transit quantity.
- Each destination receipt posts `transfer_in` and increases destination stock.
- Partial receipts cannot exceed the remaining in-transit quantity.
- Source cost is frozen at dispatch and applied to the destination product when
  received. This is the current simple-cost MVP policy; weighted-average costing
  remains a later accounting enhancement.
- Every movement references its transfer or receipt. Transfer actions also
  create business audit events.

## Safety

- All queries are tenant scoped from authenticated store context.
- A source operator can target only another branch present in their accessible
  store memberships.
- Create/edit/send/cancel require source-store context.
- Receipt requires destination-store context.
- Receipt writes require `Idempotency-Key`; key reuse with different content is
  rejected.
- Dispatch and receipt use row locks and database transactions.
- Transfer documents and receipts are never hard deleted.

## API

- `GET /api/v1/inventory-transfers`
- `POST /api/v1/inventory-transfers`
- `PATCH /api/v1/inventory-transfers/{id}`
- `POST /api/v1/inventory-transfers/{id}/send`
- `POST /api/v1/inventory-transfers/{id}/receipts`
- `POST /api/v1/inventory-transfers/{id}/cancel`

The list includes inbound and outbound transfers involving the selected store.
See `docs/API_CONTRACT.md` for request and response shapes.

## Operational Limits

- The current UI creates destinations from branches accessible to the signed-in
  user. Platform owners should grant the inventory operator access to the
  branches they coordinate.
- No shipment loss, destination rejection, or sent-transfer return workflow is
  included yet.
- No transfer valuation report or weighted-average cost calculation is included.
