# Next session

Start with [release gates](PRODUCTION_CHECKLIST.md) and [owner decisions](ROADMAP.md). For a live interruption, use [دليل الكاشير](PILOT_RUNBOOK.md) and the [retry rules](API_CONTRACT.md#retries-and-interrupted-trade) first.

## Deployed 2026-12-28

Hostinger serves the POS from [v2026.12.28](https://github.com/Bassamalsaqqa/arabi-pos/releases/tag/v2026.12.28) (`84b64f1`). Both downloaded files matched the published checksums. ZIP SHA-256 `1f7baaf62e6d430de7da1b914ed78e49a54e4bb5be581e5697fb23a52ae6162d`.

The API and menu remain on `v2026.12.21` (`14c579d`), with **56 migrations applied**. The POS update required no database changes. Check the [remaining client gates](PRODUCTION_CHECKLIST.md#before-client-data) before a pilot.

## Protect an interrupted shift

Keep the original tab, device and browser storage. Match the ticket, receipt, drawer and terminal. After renewal, retry only the original sale or collection with its saved key, even with supervisor approval. Never take or return money twice. Release a hold only after proving it is unpaid.

If no PIN supervisor is available after cutoff, have the owner check the cashier’s reference in **الصندوق / Drawer** on another signed-in device. Match cash, card, credit, debt, discounts and change. Keep the drawer open during payment review. After renewal, look up the original receipt. If approval expired and the sale is missing, choose **التحقّق مع المشرف / Verify with a supervisor** on the original till. Confirm the saved amounts and discounts before entering a supervisor PIN. If no PIN is available, check the drawer with the owner and contact support.

## Pending single-product cost protection

The local candidate requires [the reviewed cost](API_CONTRACT.md#other-writes) for changes to an existing product’s cost. Release the API and POS together. Older tabs can still save unrelated edits and echo an unchanged cost. Reload the POS before replacing or clearing a cost. No schema change is needed.

Focused SQLite and bilingual component tests cover two shipments that both display 0.33, draft recovery, stale retries and unknown versus zero cost. Before release, repeat with two real-API sessions on disposable MySQL. Open the editor at 1.00 for 3 units, receive 3.01 for 9 units in the second session, then save a different cost in the first. Confirm the draft survives, the current shipment is shown on review and only the next deliberate save can replace it.

Repeat that race with a CSV cost of 2.00. The first preview should show 1.00 for 3 units. After rejection, confirm the file, column mapping and update choice survive. Preview again and verify 3.01 for 9 units alongside 2.00 before applying. This passed in demo mode in Arabic and English at 320 and 1440 CSS pixels. Real-API verification is pending.

## Verify the candidate

For a POS-only update, compare the live shell and hashed assets with the new package. Verify the unchanged API and menu against their deployed manifests.

Run `e2e/asset-reload.spec.ts` against the local production build. If a till asset fails while the session lookup is pending, the cashier should see Retry with payment blocked. A fresh reload should restore the styled till.

After changing dependencies, run `npm audit` and `composer audit --locked` in their respective roots. Confirm a clean install and run the complete suite, including the Vitest 4 tests.

Run the [local checks](LOCAL_DEVELOPMENT.md#checks) on a clean commit, including both disposable MySQL groups, real-API browser tests and both production builds. On small screens, check the return reason and payment method with enlarged text and confirm unavailable menu items cannot be sent. For layout changes, switch from Arabic RTL to English LTR and back in the running app. Use the [device checklist](UI_BILINGUAL_ACCEPTANCE.md).

Exercise these cases on disposable data against the [posting rules](DOMAIN_WORKFLOWS.md).

- **Recovery.** Confirm a pending payment review blocks drawer close even after PIN setup. Race two cash voids and verify one payout, one stock restoration and one review. Cancel an interrupted card reservation only after proving zero payout. Verify the original till cannot proceed.
- **Branches.** Lose the creation reply, then edit the branch as owner. As the original administrator, reopen Branches in the same browser and retry the saved request. Verify the owner’s edits survive and neither the branch nor opening stock is duplicated.
- **Access.** Extend after expiry and exclude the service gap from billing. Check a billing pause separately from a sales pause. A sales pause must stop sales and the menu while allowing settlement. Account unlock must preserve the pause. Reconfirm plan retirement if the affected shops change.
- **Collections.** Check both sides of month-end in `Asia/Hebron`. Count a verified bank correction once on the original payment date and actual refunds on their own dates. Exclude undated payments.
- **Concurrent writes.** While a second till posts, verify balances, midnight aging, statement pages, original collection receipts, delivery quantities and supplier bills. Retry interrupted deliveries with saved quantities. Confirm a newer count survives batch retry and approval.

For an authorized release, follow the [GitHub and Hostinger steps](HOSTINGER_DEPLOYMENT.md) for that SHA. Refresh this handoff after each pass. Record only sanitized evidence and remaining gaps. Keep secrets, customer data and raw logs outside Git.
