# POS posting rules

[API and recovery](API_CONTRACT.md) · [Menu](ONLINE_MENU_SPEC.md) · [Laravel calculations](../backend/app/Support) · [Feature tests](../backend/tests/Feature)

## Tickets

- One open drawer per branch. Holds reserve no stock. Checkout atomically consumes any claimed hold, numbers the receipt, snapshots seller, cashier, items, codes, modifiers, costs and prices, and posts tenders, stock and customer entries. Retain history.
- Round extended lines half-up in cents. `ControlledDiscounts` applies line discounts first, then apportions the order discount over remaining values in ticket order. Subtract prior allocations from each rounded cumulative target, capped at line value. Fully discounted lines receive zero. Require reasons and a note for `other`. Cashiers need approval above `cashierMaxPercent` of gross subtotal across all discounts, or for any discount outside self-service.
- Applied payments equal subtotal less discounts, without added tax. Cash change equals tendered minus applied. Debt and store credit require one active customer. Check credit limit and redeemable balance independently. Store credit is a liability.

## Returns

- `RefundQuote` checks unique original lines, units and remaining quantities. Round the cumulative returned fraction of each discounted line, then deduct prior credits. Thirds of 10.00 return 3.33, 3.34, 3.33. Quantities determine completion even on zero-cent returns.
- Deduct previous **sources** from original tenders. Use a specific tender within its remaining balance. For `original` or alternate allocation, prorate remaining sources cumulatively by sorted method. Cancel only that sale’s unpaid debt. Return collected debt by cash or store credit. Non-debt sources may convert to credit. Credit requires an active customer and enabled tender. Explain alternate payouts and record actual **payments** separately. Stop on ambiguous history.
- For a sale with multiple cards, allocate card sources by ascending payment ID after earlier returns. Skip exhausted cards. Store credit can consume a card source without a terminal payout. Stop if the history cannot identify the remaining amounts.
- Before paying out a card refund or void, reserve it on the server. While pending, it blocks competing returns on the sale or linked replacement and collections on the affected account. It moves no money. Match each original payment to its own terminal result and amount. Post once with the reservation key. If a reply is lost, check the receipt and terminal before replaying the same request.
- Post a signed return with reason against an open session. Only `restock` restores tracked inventory and recovers cost. Use `damaged`, `waste` or `no_restock` otherwise. Exchange links an unused completed replacement sale in the branch with compatible customer. Its quoted difference posts nothing.
- Void only completed sales in their original open session. Exclude returned sales, linked replacements and collected debt. Reverse cash, stock and debt and restore redeemed credit.

## Accounts and close

- Opening debt must come first. Collections reduce oldest charges first. Age from each saved due instant by branch date. Undated charges stay current. Debt, credit or pending returns block archival.
- Only the latest eligible collection can change. Correct unreceived cash in the original open drawer or a missing transfer the same day before close. Keep the linked receipt. For actual payouts, reserve the return. Claims never expire. Stop the original till and verify funds before resolution.
- A pending card claim blocks session close, even for a card-only payout. Stop the original till before supervisor review. Record a verified full payout once or cancel only after verifying zero cash and zero card payouts. Partial or uncertain results stay pending. Cancellation blocks late posting.
- Sum signed drawer events once, including float, cash sales, collections, reversals, expenses, supplier payments, pay-ins, payouts, drops and corrections. Blind close hides open totals and events. Variance equals counted minus expected. Above the absolute threshold require reason and authority.

## Inventory and payables

- Post movements without negative stock. Count every line explicitly, including zero. Approval applies physical minus stock **at observation** once, preserving subsequent movements.
- Transfer active tracked SKU/barcode matches with identical units between accessible branches. Dispatch deducts source stock. Receipt adds destination stock. Only physical return restores source stock.
- Accepted, damaged and rejected units consume purchase orders. Backorders remain open. Only accepted units increase stock. Allocate discounts cumulatively by accepted gross value and update last net cost.
- If a supplier payment is unconfirmed, reopen that bill in the same browser as the same operator on the same register and branch. Retry the locked details with the saved key. Never pay the supplier twice. If the saved request is missing, reconcile the bill and payment records first.
- Owners or managers may correct a mistaken supplier payment only when the money never left. Keep the original, confirm the reason and post the full opposite entry now. Cash requires its original open drawer. Card and transfer require the same local day with no later close. Resolve actual payouts, uncertain settlement and closed periods with the accountant.
- Return up to remaining accepted units from one delivery at cumulative rounded net value. Unbilled returns create no credit. Match any invoice to receipt net before returning. Credit the linked bill first. Apply excess only within branch, supplier and currency. **Outstanding = total − payments − applied credits.** Credits move no cash.

## Reports

`PeriodLedger` uses after-discount `grossSales`. Deduct returns and prior-period voids once. Same-period voids cancel. Date reversals when posted. Collections and supplier payments stay separate. Estimated profit deducts signed snapshot cost and net expenses. Missing cost or unreconciled lines suppress profit. Compare the preceding equal-length period. Live balances appear only for periods ending today.

`InvoiceLedger` tracks platform billing separately in ILS using Asia/Hebron dates and exclusive service ends. Explain overrides. Resolve overlapping or unknown billed periods before charging. Void unpaid invoices only. Distinguish full payment correction from actual full refund. Renewal never settles invoices. Keep undated manual access until terms are confirmed. Account unlock preserves a subscription pause. Resume restores a trial extension only when the recorded dates and history agree. Never bill trials, placeholder dates or service gaps. A late extension restores access from its effective day. Discard future months cut short by cancellation or a price change. Confirmed service starts on renewal. An early renewal with unchanged terms starts at the current period end. Past periods require their own recorded dates and rates. Review affected shops before retiring a plan.
