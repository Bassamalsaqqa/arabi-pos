# Legacy classification and Arabic labels

## Read-only assessment

An authorized operator can run `php artisan tenant:impact <exact-tenant-ULID>` from the backend. The command accepts one current tenant ID, rejects unknown or archived companies, and emits aggregate JSON. Never select by company name, SKU, plan, sample presence or company code. No live assessment was performed.

- `practice` is the stored marker. `stores`, `orders`, `enabledMenus` and `invoices` count stored records across the tenant, including archived branches. An enabled menu row does not prove public availability. These counts cannot establish whether any transaction is genuine.
- `overview` uses the platform calculation for this tenant. Companies includes practice. Issued and net collections are month to date in ILS on the reported business calendar. Overdue is outstanding as of that date. Monthly estimate rounds annual rates at the aggregate level, so an isolated figure can differ by a cent from the change in a combined total.
- An unmarked company with unconfirmed terms adds one unconfirmed subscription and no estimated rate. Its qualifying invoices and payments still count. A marked company retains auditable manual invoices but contributes no commercial revenue, receivables or collections. Neither a Pro label nor the audit alone establishes actual amounts.

Practice merchant exports retain rows with a practice-only filename prefix. Keep these files out of commercial imports. Renaming removes the warning. Practice blocks publication, public menu reads and order checks, and hides saved WhatsApp destinations. A configured showcase can suppress outbound action without changing billing classification. No real sends or third-party delivery checks were performed.

## Separate proposal requiring approval

1. Resolve an owner-approved ID and reconcile every branch, payment, refund, invoice, open shift, order, customer, stock movement, subscription, menu and linked company. Stop on mixed or uncertain provenance. Keep the original books and provision a separate private practice tenant per prospect. Plan limits are advisory counts, so exceeding a displayed limit alone need not prevent creation.
2. For confirmed sample-only history, preview before and after totals on an isolated copy. Review loss of menu access and retrospective changes to all periods. Record expected marker, revision, dependencies and totals privately. Require separate approval before any write. Block concurrent activity, lock and recheck the reviewed state, change only the marker in one audited transaction, then reconcile access, exports and all affected periods. Abort on drift. Roll back under the same controls by restoring the prior marker only if no intervening changes occurred. Retain both audit events. Never erase invoices or reopen a public destination automatically.
3. There is no sample-reset preview endpoint. The owner reset route concerns access. Treat the counts as a review aid only. Use fresh credentials and an explicit preset on a new practice tenant. The showcase seeder rejects nonempty catalogs including archived rows and rolls back interrupted openings. Provisioning replay requires the original committed command. A setup link prefills a code and carries no expiring backend invitation grant. Check subscription expiry separately.

## Current labels only

The tracked seed sources at 5976a169 contain no ACCEPTANCE-001 mapping. CatalogPresetService decodes catalog-presets.json with JSON_THROW_ON_ERROR and SeedShowcaseStore contains Arabic literals. MySQL defaults to utf8mb4. Actual historical input, connection encoding and stored bytes remain unknown.

ReportApiTest posts a synthetic sale with قهوة بالهيل under مشروبات نابلس and a separate literal ????? label. SQLite reload, decoded range CSV JSON and UTF-8 BOM download preserve those values. An edit to the second product leaves its order item unchanged. Literal ASCII 3F bytes cannot recover lost letters. If stored text is intact, compare raw API bytes, decoding, font and spreadsheet import before proposing a data edit.

For separate bilingual review, map each exact tenant, store, product ID and linked category ID to its expected old bytes, revision and owner-confirmed Arabic replacement. The fixture labels above are examples only. Both actual replacements remain pending. Review every product sharing the category. Reject ambiguous matches, changed values and unapproved shared effects. Under separate approval lock and compare all rows in one transaction, update only current product and category name_ar, and verify reload, new exports and unchanged historical receipt snapshots. Keep a private before-image and reverse only if IDs, revisions and replacement bytes still match. Never rewrite order items, receipts, returns or prior exports.
