# Register, Staff PIN, And Approval Contract

Last updated: 2026-07-23.

## Purpose

Phase A2 identifies the physical checkout context, permits fast employee
switching without sharing owner passwords, and supports explicit manager
approval for sensitive actions. It extends the existing Sanctum and fixed-role
model; it does not create a parallel client-side authorization system.

## Register Identity

- A register belongs to exactly one store.
- Register codes are unique within a store.
- Registers are deactivated, not deleted.
- An authenticated user selects an active register after selecting a store.
- The selected register ID is stored on the current Sanctum access token.
- Selecting another store clears the register binding.
- When a store has at least one active register, POS writes fail closed until an
  active register is selected.
- Selection and register changes are written to the business audit log.

Endpoints:

- `GET /api/v1/registers`
- `POST /api/v1/registers`
- `PATCH /api/v1/registers/{registerId}`
- `POST /api/v1/registers/select`

## Staff PIN Switching

- PINs are 4-6 Western digits and belong to a user/store membership.
- PINs are hashed with Laravel `Hash`; plaintext PINs are never stored,
  returned, logged, or placed in store settings.
- Owners configure or rotate a PIN through the existing user-management
  endpoint. Payloads expose only `pinConfigured`.
- PIN switching is limited to active users assigned to the selected store.
- A successful switch creates a new role-scoped Sanctum token, preserves the
  selected register, deletes the previous token, and refreshes frontend auth
  state.
- Attempts are application-rate-limited. Switching is audited with previous
  user, new user, and register identifiers.

Endpoints:

- `GET /api/v1/staff/pin-users`
- `POST /api/v1/staff/switch`

## One-Action Manager Approval

Supported action identifiers:

- `pos.discount`
- `pos.refund`
- `pos.void`
- `inventory.adjust`
- `cash.adjust`

An approval:

1. Is requested by the currently authenticated user.
2. Requires an active owner/manager assigned to the same store and a valid PIN.
3. Is bound to the requesting user, selected store, selected register, and one
   action.
4. Expires after two minutes.
5. Is stored only as a SHA-256 token hash.
6. Is consumed under a row lock and cannot be replayed.
7. Is consumed in the same database transaction as the protected operation, so
   a failed operation does not burn the grant.
8. Produces separate `approval.granted` and `approval.used` audit events.

The client submits the returned opaque token in `X-Approval-Token`. The backend
continues to recalculate and validate the protected operation; approval never
overrides tenant scope, totals, stock rules, cash-session rules, or record
state.

Endpoint:

- `POST /api/v1/staff/approvals`

## Threat Model And Boundaries

- A PIN is a fast in-store authorization factor, not a replacement for account
  passwords or platform authentication.
- Rate limiting reduces online guessing. Production operations must also review
  repeated validation failures and rotate exposed PINs.
- Register selection identifies workflow context; it is not hardware
  attestation. A future managed-device layer may add signed enrollment secrets.
- Approval tokens remain in memory only and are passed directly to the intended
  mutation. They are not written to local or session storage.
- Shared credentials remain prohibited. Every employee needs an individual
  account and PIN.

## Rollout

The migration is
`2026_07_23_110000_create_register_and_approval_tables.php`. Deploy backend
code, run `php artisan migrate --force`, create registers and staff PINs, then
enable `manager_pin_optional` in store operations settings. Existing stores
without configured registers retain their current checkout behavior during
staged rollout.
