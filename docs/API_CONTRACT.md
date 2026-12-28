# POS API contract

Use [Laravel routes](../backend/routes/api.php) for methods and middleware, [controllers](../backend/app/Http/Controllers/Api) for validation and [remote adapters](../src/services/api) for serialized requests. [Branch](../src/types/index.ts), [platform](../src/types/platform.ts) and [question](../src/types/shopQuestions.ts) types describe the client. See [posting rules](DOMAIN_WORKFLOWS.md) and [anonymous menu access](ONLINE_MENU_SPEC.md).

## Transport and errors

Paths below are relative to `/api/v1`. Send JSON, `Accept: application/json` and the appropriate Sanctum bearer token. [The HTTP client](../src/services/http.ts) unwraps `{"data":…}` and handles empty 204 responses. Remote mode blocks offline writes and never switches to mock data. `GET /health` checks the database (200 or 503 `service_unavailable`).

Treat IDs as opaque strings, timestamps as ISO instants (persisted in UTC) and business dates as branch-local `YYYY-MM-DD`. Send amounts in currency units with at most two decimals. Explicit `*Cents` fields and refund `sources` use integer cents. Preserve leading zeroes on product codes. Only kg and liter quantities support thousandths on new sales.

Example 422 from checkout with a closed drawer

```json
{"error":{"code":"validation_failed","message":"The request data is invalid.","fields":{"cashSessionId":["An open cash session is required."]}}}
```

Use status and code before displaying field errors. Handle 401 by signing in again, 403 as denied (clear revoked sessions), 404 as unavailable, 409 as a state conflict and 429 by backing off. A network error, 5xx or unreadable response leaves a write uncertain.

## Identity and permissions

1. `POST /auth/login` with `{companyCode,username,password}` returns `AuthSession` plus `token`. Keep it in session storage. Check `GET /auth/me`. For multiple stores, choose from `GET /auth/stores` via `POST /auth/select-store` with `{storeId}` (rotates token, clears register). Missing context returns 409 `store_context_required`. Laravel scopes business requests from token and current tenant membership. `POST /auth/logout` revokes the current token.
2. Where registers exist, select an active one via `POST /registers/select` with `{registerId}`. Send the displayed `expectedRegisterId` on tickets, null for an unconfigured counter. `POST /staff/switch` with `{userId,pin}` rotates the token while retaining the register. PINs use 4–6 Western digits.
3. [Fixed abilities](../backend/app/Support/RoleAbilities.php) govern access. Cashiers sell, update customer contact details, collect payments and enter stock counts. Managers and owners can authorize returns, voids and stock adjustments. They manage catalog, expenses, supplier bills, opening debt, collection reversals, reports and recovery. Only owners manage staff, registers, settings and menu configuration or read `/role-capabilities`. Settings cannot grant permissions. Use `GET /store/settings?editor=1`, then PATCH the same URL with `{settings,revision}`. Reload stale revisions. The editor also returns live locks, which can change without a new revision.

   - `timezoneLocked` fixes the business day after a drawer opens or a financial entry posts, including reversed expenses.
   - `currencyLocked` also covers held tickets, purchase orders and either branch of a dispatched stock transfer. Draft transfers alone leave currency editable. A new receipt must agree with both branches and the dispatch currency when recorded. A verified replay returns the prior result.
   - `paymentLocks.storeCreditEnabled` and `paymentLocks.cashEnabled` protect methods needed to finish pending card refunds. The owner can still restore a disabled method. Both settings endpoints reject a conflicting edit with HTTP 422 and the corresponding `settings.*` field. Correct that field or load saved settings before retrying.

   For an existing employee, send `PATCH /users/{id}` with `role` and `reason` when changing their role in the selected branch. Use at least three letters and at most 500 characters, without credentials. The server normalizes whitespace and control characters. A missing or invalid reason returns 422 on `reason`. Creation, unchanged roles and other edits need no reason. Retry with the same key and body. One `staff.updated` audit entry records the owner, company, branch, employee, old and new roles and reason.
4. Where supported, `POST /staff/approvals` takes `{approverUserId,pin,action,operation:{path,body}}`. Use the relative path without leading slash and the [serialized operation](../src/services/approvalOperation.ts). Include reviewed `total` and `discount` inside `operation` for discounts. Send the returned token in `X-Approval-Token`. The grant is single-use, expires in two minutes and binds requester, branch, register, action and [operation details](../backend/app/Support/ApprovalOperation.php). Consumption and posting share a transaction.

Platform admins use `POST /admin/auth/login` with `{email,password}` and a separate token. Subscription changes and invoice writes require `admin.billing.manage`, retry keys and current terms or revisions. Send `expectedPeriodStart`, `expectedPeriodEnd` and `expectedEarly` together on renewal. Omit all three on immediate plan changes. The [subscription detail](../backend/app/Http/Controllers/Api/Admin/PlatformBillingController.php) distinguishes `access.endsAt` from the paid term protected on renewal (`renewalPeriodEnd`). Invoice only dates supported by `billableFrom` or `priorPeriods`. A billing pause blocks new and replacement invoices. Existing payments and corrections remain available.

Retry a lost `POST /admin/tenants/{tenantId}/stores` reply with the original payload and key. Match `creationKey`, tenant and store identity. The returned store reflects subsequent owner edits.

`GET /admin/collections` reports net ILS receipts by effective date in Asia/Hebron. Payments add to the total. Reversals and refunds subtract. Omit dates for month to date or send inclusive `from` and `to` (up to 31 days). Optionally filter by `tenantId`. Pass `nextCursor` as `before` with the same dates and company. Totals cover the entire period.

Before retiring a plan, read `GET /admin/plans/{planId}/retirement-impact`. Review each company’s sales deadline and menu access. Send the returned `token` and `confirmed: true` in `retirement` on the plan update. On a 422 for `retirement`, refresh the list and confirm again.

If `priorPayment.requiresBankEvidence` is true, verify the imported transfer against the statement. Pay the direct replacement using its original date, full amount and method with `reversalId`, the bank reference and `bankEvidenceVerified: true`. The company cannot reuse a historical transfer reference as new evidence.

For a customer statement, `GET /customers/{id}` returns the full account balances and aging plus up to 50 newest rows each in `movements`, `storeCreditMovements` and `orders`. Order summaries contain `id`, `storeId`, `customerId`, `receiptNumber`, `createdAt` and `total`. Use that section’s `nextCursors[section]` with `GET /customers/{id}/statement/{section}?cursor=…` until `nextCursor` is null. Each continuation returns only `rows` and `nextCursor`. Keep balances and available actions from the initial read. Refresh the account to see newer postings. Cursors belong to one branch, customer and section, ordered by descending creation time and ID.

A charge becomes overdue after its recorded due instant. Aging counts local calendar boundaries in the current branch timezone. Collections apply oldest first, invoice returns apply to the source first, and paired offsets cancel the original collection. For a numbered receipt, use its recorded snapshot and require an acknowledged `POST /customers/{id}/payments/{movementId}/reprints` before printing a duplicate, including during restricted access.

For an open drawer, `GET /cash-sessions/{id}/events?page=1` returns up to 25 `rows`, newest first. Send `cursor=` with the previous `nextCursor` until null. Keep `manual=1` for manual events only. Pages require `pos.sell` and all-movement pages also require `reports.read`. Blind drawers hide both. Unpaged requests and closed reports still return the full history.

## Retries and interrupted trade

- Generate one nonblank `Idempotency-Key` (up to 100 bytes) per keyed command. Preserve actor, branch, register, path, key and exact payload on retry. This covers checkout, holds and claims, refunds, opening and moving cash, collections, expenses, purchasing, stock and other documented writes in the adapters. Use a new key for a distinct transaction, even if amounts match. A conflicting replay typically returns 422 on `idempotencyKey`. Responses may show the current document. Close replays by session and matching command hash. Reprint audits are separate writes.
- [Document posting](../src/services/documentPost.ts) keeps retry keys by command in session storage. [Platform writes](../src/services/api/platformRequest.ts) retain them in memory. Unconfirmed stock adjustments, expenses, manual bills, supplier payments, deliveries and supplier returns keep their exact fields and key in this browser for the same operator, register and branch. Review and retry the saved entry unchanged, including its original shift. Check records before resubmitting if that browser state is lost. Never collect or pay out again to resolve an uncertain response.
- Tills send `X-Checkout-Stock: 1` on the catalog, checkout and recovery requests. The product list includes `stockVersion`. A confirmed checkout returns current quantities and versions in `stock` alongside `data`. Only update the same store and ignore older versions. Replays preserve the receipt and refresh those balances.
- For a lost checkout, `GET /orders/checkout-result?cashSessionId=…` with the original key returns the matching cashier/register receipt or null. A null lookup cannot rule out delayed delivery. Supervisors inspect via `POST /cash-sessions/recoveries/inspect`. Cashiers can inspect their own register’s movement, refund, void, collection or reversal. Verify evidence before supervisor confirmation at `/cash-sessions/recoveries` with the reviewed status, observations, reason and a separate key. An unposted resolution prevents a late posting. For `voided_elsewhere`, a supervisor must match each cash amount and send `cashVerified:true`. This records the review without reversing the sale again.
- 409 `subscription_restricted` includes `error.access`. Preserve pending work. Reads, specific recovery actions, close and eligible replays remain available under [subscription middleware](../backend/app/Http/Middleware/EnsureSubscriptionAccess.php). For verified money already exchanged, `POST /staff/settlements` requires supervisor verification, reason and original `operation:{path,body,idempotencyKey}`. Match terminal evidence and exact `returnedCashCents` for receipt payouts. Account suspension is a separate access denial.
- Without an active PIN supervisor, a restricted cashier can send `{operation}` to `POST /staff/settlements/review` for a received payment. For a cash collection never delivered to the server, include the original `cashPayment` body at inspection and return its unposted proof as `inspection` with the review. A sale must include received cash or confirmed card funds. Check credit, debt, discounts and change separately.
- An owner uses a separate session and the eight-digit reference at `/staff/settlements/lookup` and `/confirm`. Verify actual receipt, then confirm with the review ID, reason and password. References last ten minutes. Retry a lost confirmation unchanged. The two-minute approval window stays fixed. Only the original cashier session and register can post `{operation,review:{reference,reviewId}}` at `/staff/settlements`. Check the original receipt after a lost response. After renewal, the original cashier can send the saved sale `{operation}` to `POST /staff/settlements/resume`. It returns `none`, `unavailable`, `waiting` or `approved` and never posts or extends approval. Keep the review in memory and record only on explicit confirmation. For an unavailable review with confirmed funds, check the receipt again and use the original frozen operation with fresh supervisor PIN verification. An ordinary receipt wins without a settlement audit. Eligible owner drawer stats flag `ownerReviewPending`. A 422 on `paymentReview` blocks closing until resolution or expiry, even if a supervisor PIN becomes available. Match the payment, refresh the balance and recount.

## Ticket examples

Replace illustrative IDs. For an unconfigured register and an open session, `POST /orders` with a fresh key returns the saved order (201, matching replay 200).

```json
{
  "cashSessionId":"<session>", "expectedRegisterId":null,
  "items":[{"productId":"<product>","expectedUnit":"piece","expectedUnitPrice":6.25,"quantity":2,"modifiers":[]}],
  "payments":[{"method":"cash","amount":12.50,"tenderedAmount":20,"changeAmount":7.50}]
}
```

Send 1–200 lines and 1–10 positive payments. Modifier entries use `{groupId,optionId,expectedDelta}`. Include `scannedCodes` or deliberate `chosenCodes` when applicable. Laravel derives the cashier, snapshots, discounts and totals. Review changes before tender. For card sales send `terminalConfirmed:true` on the payment after external approval.

`POST /held-orders` uses ticket lines and `paymentMethod` without collecting or requiring an open drawer. Reprice before sale. Claim via `POST /held-orders/{id}/claim` with a separate key and open drawer. Checkout sends `heldOrderId` and that `heldClaimKey`. Claims have no timeout. To release, send `claimId`, `confirmedUnpaid:true` and the original `claimKey` or a supervisor reason with `pos.void` to `/held-orders/{id}/release`.

Preview via `POST /orders/refunds/quote` without posting money.

```json
{
  "originalOrderId":"<sale>", "cashSessionId":"<open session>", "expectedRegisterId":null,
  "lines":[{"orderItemId":"<sold line>","quantity":1,"disposition":"restock"}],
  "mode":"refund", "reasonCode":"wrong_item", "refundMethod":"original"
}
```

Review `amountCents`, `sources` (an object, `{}` when zero) and actual `payments`. Prepare `POST /orders/refunds` with the reviewed input plus `quoteId`. Requote if stale before payout. Exchanges use `mode=exchange` and `exchangeOrderId` after selling the replacement. For a void check `GET /orders/{id}?forVoid=1`, then prepare `POST /orders/{id}/void` with `expectedRegisterId` and `reason`. Use one key for the operation. If no money goes back to a card, post directly.

Audit historical printing first via `POST /orders/{id}/reprints` (reason code, 1–3 copies, note for `other`). Sales and refunds share a branch sequence (`R-`, `RF-`).

### Receipt refunds and voids with a card payout

1. **Before any payout**, POST `/orders/{id}/card-return` with `{kind,body}`. Use `refund` or `void` and the prepared body including `expectedRegisterId`, without terminal fields. Obtain any required approval for the final posting path and body. Reservation checks the grant. Posting consumes it.
2. Wait for the matching claim (201). If the reply is lost, retry the same reservation with the same key, operator, register and valid approval if required (200, `replayed:true` while active). Recheck an open claim via POST `/orders/{id}/card-return/{claimId}/check` with the same command and key. This never reserves or posts. Stop on a mismatch or failed check. After interruption, verify zero payout against the terminal and drawer before resuming.
3. After verifying each terminal result, post to the prepared path with **the same key and body** plus `terminalConfirmed:true`. A single-card sale allows optional `terminalReference`. For `cardDestinations`, send ordered `terminalReturns` even for one destination. Each row needs the exact `paymentId`, integer `amountCents`, `terminalConfirmed:true` and optional return reference `terminalReference` (up to 80 characters). Omit the top-level reference. If the reply is lost, check the receipt and replay only the unchanged final request. Never repeat a payout.
4. Supervisors list pending claims via `GET /cash-sessions/card-returns`. Stop the original till and verify all terminal and cash records. POST `/cash-sessions/card-returns/{claimId}/resolve` with a separate key, `reason`, `stopped:true`, `verified:true`, `decision`, `cardCents` and `cashCents`. For `returned`, supply exact reserved totals and terminal evidence as above. For `cancelled`, verify zero payout, send both totals as zero and omit terminal fields. Leave partial or uncertain payouts pending.

## Other writes

- Read `GET /supplier-bills/{id}/balance` before payment. POST `/supplier-bills/{id}/payments` with `expectedRemainingAmount` from that read, `amount`, `method`, optional `note` and `cashSessionId` for cash. A changed balance returns 422 on `amount`. Refresh and review the draft. After a lost reply, check the bill and retry only the saved request, even if the balance is now zero.
- To correct an entry where no money left, check `/balance?paymentId={paymentId}` for fresh `canReverse: true`. POST `/supplier-bills/{billId}/payments/{paymentId}/reverse` with `reason`, `confirmedUnpaid: true`, `expectedRemainingAmount` from that read (before correction) and a new document key. A signed payment links back via `reversalOfId`. Observe [period limits](DOMAIN_WORKFLOWS.md).
- A delivery or return POST acknowledges the original command in `data.posting` with its `key` and either `receiptId` or `returnId`. GET omits this acknowledgement. A new stale revision returns 409 on `expectedRevision`. Check for a matching replay first.
- For `POST /purchase-orders/{orderId}/returns`, send `items`, `reason`, `expectedRevision` and `expectedAmount` (the full net return value). For a linked bill also send `expectedRemainingAmount` from its current balance, including zero for a paid bill. Omit that field for a stock-only return.
- A correction or billed return with a missing or changed balance gets 422 on `expectedRemainingAmount`. Refresh the balance, review the correction or credit split and confirm again. After an uncertain response, retry the exact original body and key. Already recorded requests from older clients can replay without the balance field.
- Cashier-created contacts start with zero credit. Only managers and owners can change `creditLimit` (null means unlimited) or `paymentTermsDays` (0–365). Omitted fields retain existing terms. For customer collections, POST `/customers/{id}/payments` with amount and method. Confirm cards externally. Supervisors POST `/customers/{id}/payments/{movementId}/reserve-return` with reason and expected register before payout, then `/reverse` on that payment with the same key, reason and register plus `claimId` and `fundsReturned:true`. See [collection returns](../backend/app/Http/Controllers/Api/CollectionReturnController.php) for interrupted claims.
- If the money never arrived and nothing was paid back, a manager or owner can correct a collection only if it is the newest account movement. Use `correctableId` from `GET /customers/{id}`. A null value rules out correction, even if an older receipt appears eligible. POST `/customers/{id}/payments/{movementId}/reverse` with a fresh key and only `{reason,confirmedUnreceived:true,expectedRegisterId}`. Use null for an unconfigured register. Cash requires its original open drawer. Transfers require the same branch day and timezone, strictly after the last drawer close. Confirmed cards and pending returns are ineligible. The linked `CC-` receipt restores the debt. Reports and accountant exports offset the collection once as `collection_correction`. Retry an interrupted request unchanged. Cancelling a return claim alone leaves the debt unchanged.
- For cash collections, cash expenses and cash supplier payments, send the open `cashSessionId`. Card/transfer expenses require a reference. DELETE an expense with a reason only in its original open drawer or, for noncash, the same business day before another close. POST `/cash-sessions/{id}/close` with the latest stats `review` and either `closingAmount` or denominations. Resolve pending card and cash returns for the session and policy-blocking holds first.
- `PATCH /stock-counts/{countId}/items` accepts `{lines:[{itemId,key,input}]}` with up to 50 observations. Each key replays the exact single-line command. Read `data.items` in order and check `stopped` even on HTTP 200. A 409 or 422 there commits only earlier rows. Recount the rejected item and retain unsent rows. After a lost reply, resend unchanged lines with their original keys.
- Transfer lines and stock movements expose `unitCostSnapshot`. Dispatch freezes the source cost. Null means unknown. Zero requires evidence. Receiving stock never replaces the destination price or cost.
- Choose among SKU/barcode collisions via `GET /products/find-by-code?matches=1&code=…`. Manual deltas are positive for restock, negative for damage/waste, signed for correction. Sold-out flags never move stock.
- Preview up to 1,000 rows at `/products/import/preview`. Apply with unchanged rows, policy, key and `previewId` at `/products/import/apply`. Default create, explicit update by code, blanks preserve values. Only new tracked items accept `openingQty`. Repeat the keyed preview after a lost reply.

## Reads and exports

- `GET /customers?picker=1&page=1&search=…` returns up to 20 active customers in `rows` (`id`, `name`, `phone`) and `nextCursor`. Search by name, phone or the last six ID characters with optional `#`. Pass `cursor` with the same search. Reset it when the term changes. Select by full ID.
- `GET /orders?page=true` returns a cursor page. Preserve filters across pages. Use `kind=posted` with `from` and `to` for signed period entries. First-page controls and `/orders.csv` require `reports.read`. The unpaged list defaults to 100 and caps at 250.
- `GET /reports/daily?date=YYYY-MM-DD` and `/reports/range?from=YYYY-MM-DD&to=YYYY-MM-DD` use inclusive dates (1–366 days). `/reports/entries` accepts `type` of `expense`, `supplier`, `collection` or `cash_collection`. Returns and reversals are signed. Mixed or unknown units leave quantities blank in exports and null in JSON. Daily, range, accountant and order CSV routes return UTF-8 with BOM and escape formula prefixes. Use `download=1` for a file. [CsvDocument](../backend/app/Support/CsvDocument.php) also streams over 1 MiB, otherwise wrapping `{filename,content}` in JSON.
- Reimport `/reports/accountant.csv` by `entryKey`, including linked reversals. Reconcile with `controls=1` by local day, currency, type and method. Tender amounts already exclude change. Blind open sessions block overlapping accountant exports.
- `POST /reports/questions` is read-only for owners with server availability, branch opt-in and relevant abilities. Send only JSON `{question,locale}` (up to 160 characters, optional `ar` or `en`), no query string. For total sales, `sales_summary` gives the breakdown with a net value. `sales_gross` returns the amount before returns. Respect clarification and unavailable results.
