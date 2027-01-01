# Short successful paths

[Full journeys](actions.md) include setup, corrections and recovery. Here the operator starts on the relevant screen with a valid session and finishes at a visible result. These are short demonstrated paths, not a before/after speed comparison or proof of a global minimum. The first table records the baseline. The credit follow-up below uses the same starting screens.

## Reading the counts

Run [short-paths.spec.ts](../../e2e/short-paths.spec.ts) with `npm run test:e2e -- short-paths.spec.ts --reporter=list --retries=0` and `E2E_BUILD=1` using the repository’s sandboxed browser setup. Local Laravel, disposable SQLite shops, production bundles, one Chromium worker, touch enabled. English 1280 × 800 except Arabic credit at 360 × 740 RTL. The older annual journey used Arabic at phone width.

Each row records trusted pointer downs, key downs, input events, focus entries and scroll bursts separated by at least 200 ms. Playwright fills replace typing, including date entry. Taps include focusing fields unless already focused. Focus and scrolling can be automatic. The Tab variant taps to open and save. Native destination selection via `selectOption` costs one additional choice outside these event counts. Authentication, preparation, navigation to the starting screen, branch handoffs and API checks are outside each row. No human timing, physical scanner, QR scan or assistive technology trial is implied.

## Observed on 1 January 2027

App revision `5f2a9f7f`, 10 tests passed without retries. One successful trace per row.

| Task | Pointers | Keys | Inputs | Focus | Scroll bursts |
|---|---:|---:|---:|---:|---:|
| Credit EN touch | 5 | 0 | 3 | 6 | 0 |
| Credit EN with Tab | 2 | 7 | 3 | 9 | 0 |
| Credit AR touch | 5 | 0 | 3 | 7 | 0 |
| Credit AR with Tab | 2 | 7 | 3 | 10 | 0 |
| Add cashier | 2 | 2 | 3 | 5 | 0 |
| Exact cash | 3 | 0 | 0 | 4 | 0 |
| Sale on account | 6 | 0 | 0 | 9 | 0 |
| Collect full balance | 3 | 0 | 0 | 5 | 0 |
| Publish menu | 5 | 0 | 2 | 7 | 2 |
| Download table QR | 2 | 0 | 1 | 2 | 1 |
| Issue annual invoice | 3 | 0 | 0 | 4 | 0 |
| Count and submit | 5 | 0 | 1 | 8 | 0 |
| Approve count | 2 | 0 | 0 | 3 | 0 |
| Receive and bill | 5 | 0 | 2 | 5 | 2 |
| Part payment by transfer | 3 | 0 | 1 | 5 | 0 |
| Return for supplier credit | 4 | 0 | 2 | 4 | 0 |
| Dispatch | 6 | 1 | 2 | 7 | 0 |
| Partial receipt | 3 | 0 | 1 | 3 | 0 |
| Reject remainder | 4 | 0 | 2 | 5 | 0 |
| Resolve physical return | 4 | 0 | 2 | 5 | 0 |

The due date was entered and verified after issue. Chromium recorded zero trusted input events for that date fill. The 17 transfer taps include focusing fields, unlike the earlier 11-pointer script. The dispatch also uses Enter after the barcode and one native branch choice. Avoid interpreting either difference as a product regression.

## Outcomes checked

- Owner credit saved at 100 for 14 days in both languages. A newly created cashier signed in with cashier permissions. A 3.00 exact sale left nine units. A second 3.00 sale on account left expected cash at 3.00. Full collection cleared debt and brought expected cash to 6.00.
- Publication required confirmation. The public menu responded, the table link included table 12 and the PNG download completed. Annual issue stayed disabled without a due date and produced one issued invoice at the yearly plan price.
- Count approval left nine units. Receiving ten at 4.00 created a 40.00 bill. Paying 15.00 and returning two for 8.00 credit left 17.00 due and eight units.
- Dispatching five from ten and receiving three left the source at five and destination at three after rejection. Confirming the physical return of two restored the source to seven and left the destination at three.

## What the earlier counts included

| Earlier journey | Pointers / inputs in actions.md | Boundary of the shorter task |
|---|---:|---|
| Customer and credit terms | 12 / 5 | Owner creates the contact with terms together. Cashier contact edits, concurrent manager changes and failed validation remain separate tests. |
| Menu draft through QR | 12 / 8 | Publish a ready catalog for pickup and dine-in, then download a table QR. Excludes draft, overnight hours, customization and pause. |
| Annual invoice | 17 / 11 | Issue from an existing yearly company. Payment, correction and refund are separate operations. |
| Staff lifecycle | 12 / 10 | Add an active cashier without a PIN. Excludes inactive login, PIN validation, retries and later edits. |
| Delivery, payment and credit | 15 / 12 | Start on a sent purchase order with known cost. Excludes supplier and order creation, invalid quantities and a lost reply. |
| Transfer discrepancy | 11 / 8 | Dispatch, partial receipt, rejection and physical return. Excludes invalid scans, overage and retry. Scripted fills in older tests could skip field taps. |

## Credit keyboard follow-up

At `cf57401a` the expanded section puts authorized credit fields ahead of optional contact details. In both languages the Tab path took five key presses instead of seven. Focus entries fell from 9 to 7 in English and 10 to 8 in Arabic. Touch remained five taps. The two contact-only cashier tests also passed and preserved the manager’s limit and terms. All six Chromium cases ran without retries. To compare, use the driver at `9d2a1b85` for the original order and the current driver for the one-Tab assertion.

## Friction worth testing

- **Menu** — Offer an editable link suggestion from the store name with availability validation. Keep the destination, number and publication review visible. Never silently expose a company login code.
- **Invoice and staff** — Keep the company shortcut, agreed rate, service dates and default cashier role. Require a deliberate due date and retain privileged access review. Avoid adding another confirmation to routine cashier creation.
- **Receiving and transfers** — Keep the full-quantity shortcut for a checked complete delivery. For a discrepancy, test a labeled action to copy the remaining quantity after choosing the decision. Leave the field blank initially, require a reason, and confirm physical return before restoring source stock.
