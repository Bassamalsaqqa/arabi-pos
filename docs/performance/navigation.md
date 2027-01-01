# Direct merchant links

When a remote tab has a merchant token, opening `/` or `/reports` now starts the matching page import during session recovery. Query strings do not affect the match. These two pages share the existing till optimization. Other URLs keep their previous loading behavior.

The token is only a hint. An expired session can download the requested page code. The page still mounts through the store and ability checks in ProtectedRoute. Only then can it query business data. The lazy component receives the original import promise so that a failed stylesheet still blocks the till.

## Local comparison

Compare production builds of `5528202b` and this change using Node 24.22.1, the locked dependencies and `npm run build` in separate directories. Use one worker. In sandboxed Chromium 151.0.7922.34 at 1280 × 720, use one tab, a blank document between navigations and Playwright request interception with caching disabled. Pin Chromium and the harness to one CPU. Alternate build order for six pairs per path.

- Intercept all requests locally. Serve the built shell and assets from disk. Delay only the matching DashboardPage or ReportsPage JavaScript file by 200 ms.
- Set English and a synthetic merchant token in browser storage. Return health immediately. Delay auth/me by 450 ms and return a synthetic owner with reports.read and one selected store. Return the same store immediately on the store request.
- From the auth/me request, time the start of the page script request and the first reports/daily or reports/range request. Reject any business request before releasing auth. Stop before returning report data.

The table shows median start times in milliseconds from the auth/me request. Negative values mean the script request started first.

| Path | Script before | Script after | Report request before | Report request after |
| --- | ---: | ---: | ---: | ---: |
| `/reports` | 474.5 | -34 | 694.5 | 531 |
| `/` | 473.5 | -27.5 | 698.5 | 523 |

A separate fresh-context run stalled during a later navigation on the shared worker. Its one completed pair per route is excluded. These results measure when the page can start requesting data under imposed delays. They do not measure visible report completion or predict a production speedup.

The [production-build tests](../../e2e/merchant-startup.spec.ts) hold session recovery open. Only the requested page module loads. The protected workspace stays hidden and no business requests start. Rejecting the token returns the user to the login form. Anonymous links skip all three protected imports.
