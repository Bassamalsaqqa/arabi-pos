# Studio contrast measurements

Measured from the [default Studio palette](../../src/assets/arabi/colors.css) using linearized sRGB relative luminance. Ratios are rounded for display after each assertion. The [test](../../src/test/studio-contrast.test.ts) checks text at 4.5 or higher and graphics at 3 or higher. The disabled till uses muted on well. Destructive actions use paper on red, the same ratio as red on paper. Charts still require text or symbol labels. These pairs cover the design tokens. Merchant overrides, transparency, OS settings and individual controls need separate checks.

| Foreground on surface | Light | Dark |
|---|---:|---:|
| text on paper | 16.05 | 14.55 |
| text on canvas | 14.55 | 17.07 |
| text on well | 14.48 | 11.95 |
| muted on canvas | 5.59 | 10.04 |
| muted on paper | 6.16 | 8.56 |
| muted on well | 5.56 | 7.03 |
| rail-text on rail | 13.40 | 15.99 |
| on-selected on selected | 10.18 | 10.18 |
| on-brand on brand | 7.61 | 8.16 |
| on-pay on pay | 5.35 | 8.69 |
| purple on tint | 7.11 | 6.87 |
| green on mint | 6.00 | 6.72 |
| warn on honey | 6.58 | 7.62 |
| red on rose | 5.04 | 7.02 |
| blue on sky | 6.36 | 6.71 |
| red on paper | 5.80 | 8.71 |
| red on canvas | 5.26 | 10.22 |
| focus on paper | 6.23 | 10.17 |
| focus on canvas | 5.65 | 11.93 |
| chart-1 on paper | 7.61 | 7.89 |
| chart-1 on canvas | 6.90 | 9.26 |
| chart-2 on paper | 5.35 | 9.41 |
| chart-2 on canvas | 4.85 | 11.04 |
| chart-3 on paper | 5.01 | 10.60 |
| chart-3 on canvas | 4.54 | 12.44 |
| chart-4 on paper | 6.89 | 9.15 |
| chart-4 on canvas | 6.25 | 10.73 |
