import { expect, test } from "@playwright/test";
import { dictionaries } from "../src/i18n/dictionaries";
import { shop, visit } from "./shop";
import { capture } from "./platform";
import { expectSummaryAmount, ils } from "./summary-amount";

const amount = 1_234_567.89;
const views = [
  { path: "/reports", resource: "reports/range?*", label: "figures.net",
    totals: { orderCount: 1, netSales: amount, grossSales: amount, averageOrderValue: amount } },
  { path: "/customer-debts", resource: "customers/balances", label: "debts.totalDebt",
    totals: { debt: amount, customers: 1, debtors: 1 } },
  { path: "/supplier-bills", resource: "supplier-bills/totals", label: "suppliers.totalPayable",
    totals: { outstanding: amount, unpaid: 1 } },
] as const;

for (const locale of ["ar", "en"] as const) {
  for (const { path, resource, label, totals } of views) {
    test(`large total stays on one line with 125% text · ${path} · ${locale}`, async ({ page, request }) => {
      const { session } = await shop(request, "blank");
      await page.setViewportSize({ width: 320, height: 740 });
      // Patch only this view's authenticated read, including any refetches.
      await page.route("**/api/v1/" + resource, async route => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        if (!response.ok()) return route.fulfill({ response });
        const json = await response.json();
        Object.assign(path === "/reports" ? json.data.summary : json.data, totals);
        await route.fulfill({ response, json });
      });
      await visit(page, session.token, path, locale);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });

      const main = page.getByRole("main");
      const name = dictionaries[locale][label];
      const cell = path === "/reports" ? main.getByRole("button", { name })
        : main.getByText(name, { exact: true }).locator("..");
      for (const width of [320, 768, 1024, 1366]) {
        await test.step(`${width}px`, async () => {
          await page.setViewportSize({ width, height: 740 });
          const value = cell.locator("bdi");
          await expectSummaryAmount(value, ils(amount, locale));
          const columns = await cell.evaluate(node => {
            const cards = Array.from(node.parentElement!.children);
            return cards.filter(card => card.getBoundingClientRect().top === cards[0].getBoundingClientRect().top).length;
          });
          expect([1, 2, 4]).toContain(columns);
          if (width === 320 || width === 1024) {
            await capture(page, `large-${path.slice(1)}-${locale}-${width}`);
          }
        });
      }
    });
  }
}
