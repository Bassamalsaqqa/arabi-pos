import { expect, test, type Locator } from "@playwright/test";
import { dictionaries, type Locale, type TranslationKey } from "../src/i18n/dictionaries";
import { platformText } from "../src/i18n/platform";
import { capture } from "./platform";
import { expectSearchHint } from "./search-hint";
import { base, bearer, shop } from "./shop";

const phone = { width: 320, height: 568 };
const desktop = { width: 1366, height: 768 };
const app = "http://127.0.0.1:4173";
const menu = "http://127.0.0.1:4174";
test.use({ viewport: phone });

// Each route gets a fresh browser context. Only the disposable Laravel fixture is shared.
let merchant: string, admin: string, slug: string;
test.beforeAll(async ({ request, baseURL }) => {
  expect(baseURL).toBe(app);
  const { session, headers, adminHeaders, tenant, owner } = await shop(request, "market");
  merchant = session.token;
  admin = adminHeaders.Authorization.split(" ")[1];
  slug = owner.companyCode;
  const branch = await request.post(base + "/admin/tenants/" + tenant.id + "/stores", {
    headers: adminHeaders, data: { name: "Jericho", nameAr: "أريحا" },
  });
  expect(branch.ok(), "Second branch for the picker").toBeTruthy();
  const drawer = await request.post(base + "/cash-sessions", {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 },
  });
  expect(drawer.ok(), "Open the synthetic till").toBeTruthy();
});

type Label = TranslationKey | readonly [string, string];
const searchLabels: Record<string, Label> = {
  "/pos": "pos.searchPlaceholder",
  "/products": "catalog.search",
  "/orders": "orders.searchPlaceholder",
  "/customer-debts": "debts.search",
  "/supplier-bills": "bills.search",
  "/admin/tenants": platformText.searchShop,
  "/admin/subscriptions": platformText.searchShop,
  "/admin/invoices": platformText.findBill,
};
type Marker = (main: Locator, locale: Locale) => Locator;
type View = [path: string, api: string, heading: Label | null, ready: Marker];
const label = (key: Label, locale: Locale) =>
  typeof key === "string" ? dictionaries[locale][key] : key[locale === "ar" ? 0 : 1];
const text = (key: Label): Marker => (main, locale) => main.getByText(label(key, locale), { exact: true }).first();
const water: Marker = (main, locale) => main.getByRole("button", { name: locale === "ar" ? /^مياه معبأة/ : /^Bottled water/ });

function routes(scope: "merchant" | "admin" | "public" | "menu", views: View[]) {
  for (const [path, endpoint, heading, marker] of views) {
    test(scope + " " + path + " · bilingual route layout", async ({ page }) => {
      const origin = scope === "menu" ? menu : app;
      const address = origin + path.replace(":slug", slug);
      const api = "/api/v1/" + endpoint.replace(":slug", slug);
      const failures: string[] = [];
      page.on("pageerror", error => failures.push(error.message));
      page.on("requestfailed", request => {
        const resource = new URL(request.url()).pathname;
        const reason = request.failure()?.errorText;
        if (resource.startsWith("/api/v1/") && reason !== "net::ERR_ABORTED") failures.push(reason + " " + resource);
      });
      page.on("response", response => {
        const resource = new URL(response.url()).pathname;
        if (response.status() >= 500 || (resource.startsWith("/api/v1/") && response.status() >= 400)) {
          failures.push(response.status() + " " + resource);
        }
      });
      if (scope === "merchant" || scope === "admin") {
        await page.addInitScript(({ origin, scope, token }) => {
          if (location.origin !== origin) return;
          sessionStorage.setItem("pos.remote." + scope + "-token", token);
          localStorage.setItem("pos.locale", "ar");
        }, { origin, scope, token: scope === "merchant" ? merchant : admin });
      }

      // The menu root has no slug and intentionally makes no API request.
      const [loaded] = await Promise.all([
        endpoint && page.waitForResponse(response => {
          const url = new URL(response.url());
          return url.origin === origin && url.pathname === api && response.request().method() === "GET";
        }, { timeout: 8000 }),
        page.goto(address),
      ]);
      if (loaded) expect(loaded.ok(), api + " returned " + loaded.status()).toBeTruthy();

      const main = page.getByRole("main");
      const key = scope + "-" + (path.slice(1).replace(":slug", "catalog").replace(/\W+/g, "-") || "home");
      for (const locale of ["ar", "en"] as const) {
        if (locale === "en") {
          if (heading === "login.notFound") {
            // The standalone 404 has no language switch.
            await page.evaluate(() => localStorage.setItem("pos.locale", "en"));
            await page.reload();
          } else {
            await page.getByRole("button", { name: "English", exact: true }).click({ timeout: 5000 });
          }
        }
        const dir = locale === "ar" ? "rtl" : "ltr";
        for (const size of locale === "ar" ? [phone, desktop] : [desktop, phone]) {
          const name = `route-${key}-${locale}-${size.width}x${size.height}`;
          await test.step(name, async () => {
            if (page.viewportSize()?.width !== size.width) await page.setViewportSize(size);
            await expect(page).toHaveURL(address);
            await expect(page.locator("html")).toHaveAttribute("lang", locale);
            await expect(page.locator("html")).toHaveAttribute("dir", dir);
            await expect(main).toHaveCSS("direction", dir);
            if (heading) await expect(page.getByRole("heading", {
              level: 1, name: label(heading, locale), exact: true,
            })).toBeInViewport();
            const ready = marker(main, locale);
            await expect(ready).toBeVisible();
            await expect(ready).toBeEnabled();
            await expect(main.getByText(dictionaries[locale]["common.loading"], { exact: true })).toHaveCount(0);
            await expect(main.getByText(dictionaries[locale]["common.loadError"], { exact: true })).toHaveCount(0);
            if (scope === "menu" && path === "/") {
              await expect(main.getByRole("button", { name: /إعادة المحاولة|Try again/ })).toHaveCount(0);
            }
            if (size === phone) {
              await page.evaluate(() => document.fonts.ready);
              if (scope === "admin") {
                const title = page.locator('header a[href="/admin"] span:last-child').first();
                await expect(title).toHaveText(label(platformText.console, locale));
                expect(await title.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
              }
            }
            await capture(page, name);
            if (size === phone && searchLabels[path]) {
              const fullLabel = label(searchLabels[path], locale);
              const field = main.getByLabel(fullLabel, { exact: true });
              await expectSearchHint(field, fullLabel);
              await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
              for (const width of [320, 1024]) {
                await page.setViewportSize({ width, height: 740 });
                await expectSearchHint(field, fullLabel);
                await capture(page, `hint-${key}-${locale}-${width}-125`);
              }
              await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
              await page.setViewportSize(size);
            }
            expect(failures).toEqual([]);
          });
        }
      }
    });
  }
}

routes("merchant", [
  ["/select-store", "auth/me", ["سوق فلسطين", "Palestine Market"], (m, l) => m.getByRole("button", { name: l === "ar" ? /أريحا/ : /Jericho/ })],
  ["/", "reports/daily", "figures.today", text("dashboard.topProducts")],
  ["/pos", "products", null, water],
  ["/orders", "orders", "orders.title", text("history.none")],
  ["/categories", "categories", "categories.title", text(["مشروبات", "Beverages"])],
  ["/products", "products", "products.title", text(["مياه معبأة", "Bottled water"])],
  ["/modifiers", "modifier-groups", "modifiers.title", text("modifiers.first")],
  ["/cash-sessions", "cash-sessions/current", "nav.cashSessions", m => m.getByTestId("cash-movement")],
  ["/reports", "reports/range", "reports.title", text("figures.empty")],
  ["/expenses", "expenses", "expenses.title", text("expense.emptyToday")],
  ["/supplier-bills", "supplier-bills", "bills.title", text("bills.empty")],
  ["/customer-debts", "customers", "debts.accounts", text("debts.emptyCustomers")],
  ["/stock-counts", "stock-counts", "nav.stockCounts", text("count.empty")],
  ["/purchase-orders", "purchase-orders", "nav.purchaseOrders", text("purchase.empty")],
  ["/inventory-transfers", "inventory-transfers", "nav.inventoryTransfers", text("transfer.empty")],
  ["/settings", "store/settings", "settings.title", (m, l) => m.getByLabel(label("settings.storeName", l), { exact: true })],
  ["/users", "users", "users.title", m => m.getByRole("button", { name: /Shop Owner/ })],
]);

routes("admin", [
  ["/admin", "admin/overview", platformText.recent, m => m.getByTestId("billing-totals")],
  ["/admin/tenants", "admin/tenants", platformText.shops, m => m.getByTestId("company-results").getByRole("link").first()],
  ["/admin/plans", "admin/plans", "admin.nav.plans", m => m.getByTestId(/^edit-/).first()],
  ["/admin/subscriptions", "admin/subscriptions", platformText.registered, m => m.getByTestId("terms-results").getByRole("link").first()],
  ["/admin/invoices", "admin/invoices", platformText.invoices, m => m.locator("section > [role=status]")],
  ["/admin/audit", "admin/audit-logs", "admin.nav.audit", m => m.getByTestId("activity-list").getByRole("listitem").first()],
  ["/admin/settings", "admin/settings/security", platformText.policy, m => m.locator("#password-minimum")],
]);

routes("public", [
  ["/login", "health", "login.title", m => m.locator("#companyCode")],
  ["/admin/login", "health", platformText.signIn, m => m.locator("#email")],
  ["/unknown", "health", "login.notFound", m => m.locator('a[href="/pos"]')],
  ["/admin/unknown", "health", "login.notFound", m => m.locator('a[href="/admin"]')],
]);

routes("menu", [
  ["/", "", ["القائمة غير متاحة", "Menu unavailable"],
    text(["افتح رابط قائمة المتجر أو امسح رمزها بالكاميرا.", "Open the shop’s menu link or scan its QR code."])],
]);

test.describe("published menu", () => {
  test.beforeAll(async ({ request }) => {
    const headers = bearer(merchant);
    const url = base + "/store/online-menu";
    const settings = await request.get(url, { headers });
    expect(settings.ok()).toBeTruthy();
    const saved = await request.patch(url, { headers, data: {
      ...(await settings.json()).data, slug, enabled: true, defaultLocale: "ar", availabilityOverride: "open",
      whatsappNumber: "970599123456", serviceModes: ["pickup", "dine_in"],
    } });
    expect(saved.ok()).toBeTruthy();
  });
  routes("menu", [
    ["/:slug", "public/menu/:slug", ["رام الله", "Ramallah"], water],
    ["/:slug?table=12", "public/menu/:slug", ["رام الله", "Ramallah"], (m, l) => m.getByText(l === "ar" ? "طاولة 12" : "Table 12", { exact: true })],
  ]);
});
