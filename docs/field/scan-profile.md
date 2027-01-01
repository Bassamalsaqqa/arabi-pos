# Checkout scan feedback

On this worker, WebKit p95 fell from 236–256 ms to 51–57 ms. The full 30-line sequence took 3.87–4.17 seconds instead of 9.29–9.58 seconds. Chromium medians stayed within 8.3–9.3 ms. Chromium p95 varied in both directions, including a 22.6 ms Arabic run on the candidate.

## Where WebKit spent time

The [earlier trial](store-workflows.md#measuring-the-scanner) reported 269–274 ms p95. A separate English WebKit diagnostic reproduced 276 ms. From the suffix key to the first DOM observation of the new line took 24 ms median and 46 ms p95. Instrumented storage calls took at most 2 ms per scan. The time to read the ticket’s scroll height was 14 ms median and 28 ms p95, included in the DOM timing.

The delay followed the product grid. In a temporary CSS probe on the original build, hiding the ticket left four subsequent frames at 192–214 ms. Hiding the products brought them to 14–18 ms. Disabling animations and transitions left them at 213–224 ms. Removing just the grid button shadows yielded 14–23 ms. Restoring the shadows while hiding the grid icons returned to 208–214 ms. Each condition lasted five scans, with the first scan spanning the style change. These probes guided the change and are excluded from the paired runs.

The only rendering change is a crisp 1 px shadow instead of a 4 px blur on each product tile. It leaves the button dimensions, price sizing, quantity feedback, ticket scrolling and synchronous draft writes intact. A camera-only control with the old CSS still measured 243–251 ms p95 in Arabic and 264–286 ms in English on WebKit across two runs.

## Paired production runs

Each cell shows run 1 and run 2 in chronological order **within each build**. A is the original POS from `49add706` (same application source as `5f2a9f7f`). B includes the POS camera result handling and the shadow change. Order was A, B, B, A. Each run used a fresh local Laravel/SQLite fixture, one Playwright worker, desktop 1024 × 600 and a new shop per case. All cases scanned 30 different six-digit product codes using F9 and alternating Tab and Enter. The test checks 30 rows and 60.00 before and after reload, ten units still in stock for each product and zero posted orders.

| Engine · locale | Build | Frame p50 (ms) | Frame p95 (ms) | DOM p95 (ms) | Series (ms) |
|---|---|---:|---:|---:|---:|
| WebKit · AR | A | 214 / 213 | 254 / 236 | 49 / 52 | 9536 / 9584 |
| WebKit · AR | B | 27 / 26 | 51 / 54 | 51 / 35 | 3961 / 4168 |
| WebKit · EN | A | 212 / 214 | 241 / 256 | 31 / 37 | 9292 / 9368 |
| WebKit · EN | B | 31 / 23 | 57 / 56 | 44 / 37 | 3938 / 3866 |
| Chromium · AR | A | 9.2 / 9.3 | 14.5 / 13.8 | 14.1 / 11.4 | 2863 / 2884 |
| Chromium · AR | B | 9.2 / 9.2 | 13.6 / 22.6 | 13.4 / 22.4 | 2889 / 2864 |
| Chromium · EN | A | 9 / 8.3 | 19.9 / 16.5 | 19.7 / 13.4 | 2836 / 2649 |
| Chromium · EN | B | 8.4 / 8.4 | 18.5 / 13.2 | 16.8 / 13 | 2756 / 2650 |

Frame time starts on the suffix key and ends in the first animation frame callback with the expected line count. The DOM observer separately records when the committed row is first observable. Neither measures pixels reaching a physical screen. Total series time includes Playwright typing and waiting. Percentiles use nearest rank within each 30-scan series. This headless Linux result leaves physical Safari, camera hardware, handheld readers and field load unverified.

## Integrated repeat at `f6c7e122`

The same production checkout test ran twice per engine and language after the pending-lookup safeguard. With generated camera frames in separate cases, all 16 tests passed without retries. Use the command below without the file filter and replace the grep arguments with `--grep '30 scanned lines|local camera reader' --repeat-each=2`.

| Engine · locale | Frame p50 (ms) | Frame p95 (ms) | DOM p95 (ms) | Series (ms) |
|---|---:|---:|---:|---:|
| WebKit · AR | 27 / 27 | 53 / 65 | 31 / 42 | 3799 / 4143 |
| WebKit · EN | 27 / 26 | 67 / 60 | 29 / 32 | 3879 / 3803 |
| Chromium · AR | 9.1 / 9.5 | 12.9 / 17.4 | 12.6 / 15.6 | 2677 / 2683 |
| Chromium · EN | 8.4 / 8.2 | 17.9 / 14.1 | 14 / 13.9 | 2611 / 2723 |

## Reproduction

Use the [same test file](../../e2e/shop-scanning.spec.ts) on both revisions, including the DOM observer and reload checks. Run the following in each prepared checkout in the order above. The measurements reused the corresponding Vite production output and menu build between runs, skipping only the rebuilds in the local fixture runner. The standard command below rebuilds before timing.

```sh
export GOMAXPROCS=2 LP_NUM_THREADS=2 UV_THREADPOOL_SIZE=2
export PLAYWRIGHT_BROWSERS_PATH="$HOME/.local/state/arabi-pos/field-5976/pw"
export PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=debian13-x64
export CI=1 E2E_BUILD=1 E2E_WEBKIT=1
flock -w 900 "$HOME/.local/state/arabi-pos/pr8-followup/browser.lock" \
  taskset -c 2,3 npm run test:e2e -- e2e/shop-scanning.spec.ts \
  --grep '30 scanned lines' --retries=0 --reporter=list
```

The worker used Node 24.22.1 and Playwright 1.62.1 with Chromium build 1234 and WebKit build 2336. For the POS camera callback tests, run `npx vitest run src/test/pos-return-scanning.test.tsx --maxWorkers=1`. Those tests substitute the decoder and cover acceptance, unsaved drafts, unknown and ambiguous codes, insufficient stock and required measurement.
