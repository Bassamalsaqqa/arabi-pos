# Admin field checks

## Usage after a change

The company record owns usage counts. The subscriptions list and the subscription terms have separate query keys. Refreshing either left the open company record unchanged. The session default disables focus refresh, and selecting another company tab keeps the same record mounted.

An extra regression caught a return during the first uncached request. With no earlier data, a refetch joined the original promise. Cancelling the matching company query first now lets the new 21-product response win even if the 13-product response completes last.

The company record now refreshes on window focus, visible document return and company tab changes. Branches and Subscription also check every 30 seconds while visible. This is a polling interval, not a delivery deadline. Background tabs, offline periods and slow requests can extend it. Successful admin writes still invalidate admin queries. The usage panel labels previously loaded counts while updating and after a failed refresh. An overage such as 3 branches against guidance of 1 does not prevent adding another branch.

Run the synthetic field checks with `npx vitest run --maxWorkers=1 src/test/platform-branch src/test/platform-setup-review`. The timing checks use a controlled clock and mocked API replies. They do not measure network latency or two authenticated browser sessions.

- Cross-session simulation starts with 13 products. A five-second old read overlaps a window return. On the original code the screen still showed 13 at 5,001 ms. The return read supplies 21 after 1,200 ms. Check the previous-count notice at 1,199 ms, 21 at 1,201 ms and no rollback at 5,001 ms.
- Same-session simulation saves a branch once. Check the previous branch count at 1,199 ms and the new count at 1,201 ms with the same 1,200 ms read delay.
- Check a failed refresh followed by visibility return, and a Branches to Subscription switch showing 21 of 50 without a page reload.

## Practice handoff

For a custom username, send it privately and send the password separately. The copied invitation and link omit both. The sign-in page focuses the empty username field and explains where to get it. Only an account whose confirmed username is exactly the public default gets the existing default-name hint. Access and post-login routing still depend on the authenticated session. An expired trial blocks both invitation actions. Check grace, restricted access and custom sign-in in the setup tests.

The platform suites exercise synthetic setup, branch retry, plan and subscription changes, pricing, renewal, pause, resumption, invoice corrections and payment reversals. These checks do not prove live permissions, external delivery, actual commercial totals, database cleanup or a production deployment.

## Local verification

All 148 tests in 15 files passed with Vitest 4.1.12 using `npx vitest run --maxWorkers=1 src/test/platform- src/test/admin- src/test/practice-merchant src/features/admin`. Scoped ESLint and the production build passed. The timing observations above are from jsdom. Physical touch, responsive layouts and real multi-session browser behavior remain unverified.
