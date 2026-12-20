import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("cashier finds the 21st identical customer by page and receipt code · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { headers, owner } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const name = "محمد أحمد";
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) ids.push((await post("/customers", { name, note: "Private note" })).id);
    ids.sort(); // The picker orders equal names by full ID.
    const codes = ids.map(id => "#" + id.slice(-6).toUpperCase());
    const last = codes[20];
    await post("/cash-sessions", { openingFloat: 0 });
    await post("/products", { name: "Milk", nameAr: "حليب", price: 9, unit: "piece", trackStock: true, active: true, stockQty: 10 });
    const staff = { username: "till", password: "Test-" + crypto.randomUUID() };
    await post("/users", { ...staff, name: "Noor", role: "cashier" });
    const login = await post("/auth/login", { ...staff, companyCode: owner.companyCode });
    const reads: URL[] = [];
    page.on("request", req => {
      if (new URL(req.url()).pathname.startsWith("/api/v1/customers")) reads.push(new URL(req.url()));
    });
    if (ar) await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, login.token, "/pos", locale);
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    await page.getByRole("button", { name: ar ? /^حليب / : /^Milk / }).click();
    if (ar) await page.getByTestId("show-ticket").click();
    await page.getByRole("button", { name: ar ? "طرق أخرى" : "Other methods", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const button = (label: string) => dialog.getByRole("button", { name: label, exact: true });
    await expect(button(ar ? "ربط زبون" : "Link a customer")).toBeEnabled();
    expect(reads).toHaveLength(0);
    await button(ar ? "ربط زبون" : "Link a customer").click();
    const search = dialog.getByLabel(ar ? "اختر العميل" : "Select customer", { exact: true });
    const matches = dialog.getByRole("button", { name: /محمد أحمد/ });
    const first = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/customers" && new URL(r.url()).searchParams.get("search") === name);
    await search.fill(name);
    const response = await first;
    await expect(matches).toHaveCount(20);
    await expect(matches.getByText(/^#/)).toHaveText(codes.slice(0, 20));
    const { rows } = (await response.json()).data;
    expect(rows).toEqual(ids.slice(0, 20).map(id => ({ id, name, phone: null })));
    await button(ar ? "التالي" : "Next").click();
    await expect(matches).toHaveCount(1);
    await expect(matches).toContainText(last);
    await expect(button(ar ? "التالي" : "Next")).toBeDisabled();
    await button(ar ? "السابق" : "Previous").click();
    await expect(matches.getByText(/^#/)).toHaveText(codes.slice(0, 20));
    await button(ar ? "التالي" : "Next").click();
    const selectLast = async () => {
      await matches.filter({ hasText: last }).click();
      await expect(search).toHaveCount(0);
      await expect(dialog.getByText(last, { exact: true })).toBeVisible();
      expect(reads.at(-1)?.searchParams.get("id")).toBe(ids[20]);
    };
    await selectLast();
    await button(ar ? "تعديل" : "Edit").click();
    await search.fill(ar ? last.toLowerCase() : last.slice(1));
    await expect(matches).toHaveCount(1);
    await selectLast();
    await button(ar ? "ربط بالفاتورة" : "Link to ticket").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("ticket-lines").getByText(last, { exact: true })).toBeVisible();
    expect(reads.every(url => url.searchParams.get("picker") === "1")).toBe(true);
  });
}
