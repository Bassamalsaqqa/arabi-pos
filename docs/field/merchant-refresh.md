# Merchant refresh after refunds

At 5976a169 a simulated return left the old report visible through the one-second assertion timeout. The catalog could reuse a fresh cache for 30 seconds. A visible tab could stay stale indefinitely because focus refresh was disabled. Invalidation alone can also join a first read started before a write.

Products, Reports and Dashboard now recheck on mount, tab return, window refocus and restored pages. Loading and retry states replace unverified values. Checkout, catalog changes and receipt reversals cancel affected reads before invalidation. Checkout retains its separate versioned till stock update. No polling or cross-session notification is added. A continuously open page still needs a return or refresh to see another session's writes.

## Local evidence

Single-worker Vitest with synthetic data, no server. In one instrumented Reports run, the old supplier label disappeared after 33 ms on same-session write invalidation and 35 ms on simulated return after another session's change. After waiting 150 ms from disappearance and superseding the blocked request, updated content appeared 463 ms and 301 ms respectively from the trigger. The delayed old result could not replace it. These are jsdom observation times under shared worker load, not network latency or field benchmarks.

Run the catalog-return, merchant-reads, reports-and-dashboard, business-day, receipt-refunds and checkout-session tests with one worker. Physical devices, separate live sessions and deployment remain unverified.
