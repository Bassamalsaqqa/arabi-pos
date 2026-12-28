import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

const other = (page: Page) => page.getByRole("button", { name: /طرق أخرى|Other methods/ });
const cash = (page: Page) => page.locator("#cash-received");
const exact = (page: Page) => page.getByRole("button", { name: /بالضبط|Exact amount/ });
const complete = (page: Page) => page.locator(".pos-action-primary");
const dialog = (page: Page) => page.getByRole("dialog");

async function ticket(request: APIRequestContext, page: Page, locale: "ar" | "en") {
  const { headers, owner } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Drinks" });
  const item = { categoryId: category.id, productType: "retail_item", unit: "piece", active: true,
    trackStock: true, lowStockThreshold: 1, stockQty: 2, cost: 1, modifierGroupIds: [] };
  const water = await post("/products", { ...item, name: "Water", nameAr: "مياه", price: 3 });
  await post("/products", { ...item, name: "Box", nameAr: "صندوق", price: 50 });
  const staff = { username: "till", password: "till-test-98461" };
  await post("/users", { ...staff, name: "Noor", role: "cashier" });
  const login = await post("/auth/login", { ...staff, companyCode: owner.companyCode });
  await visit(page, login.token, "/pos", locale);
  const product = page.getByRole("button", { name: /^(مياه|Water) / });
  await product.click();
  await expect(other(page)).toBeEnabled();
  const stats = async () => (await (await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers })).json()).data;
  const requireChoice = async (reload = true) => {
    const group = await post("/modifier-groups", { name: "Serve with", nameAr: "مع", selectionType: "multiple",
      required: true, minSelect: 1, maxSelect: 3, options: [{ name: "Mint", nameAr: "نعناع", priceDelta: 0.25 },
        { name: "Lime", nameAr: "ليمون", priceDelta: 0 }, { name: "Ice", nameAr: "ثلج", priceDelta: 0 }] });
    const result = await request.patch(base + "/products/" + water.id, { headers, data: { modifierGroupIds: [group.id] } });
    expect(result.ok(), await result.text()).toBeTruthy();
    if (!reload) return group.id;
    const loaded = page.waitForResponse(r => r.url().includes("/api/v1/modifier-groups") && r.request().method() === "GET");
    await page.reload();
    expect((await loaded).ok()).toBeTruthy();
    return group.id;
  };
  return { product, stats, requireChoice, headers };
}

async function blocked(page: Page) {
  await expect(cash(page)).toBeDisabled();
  await expect(exact(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: /فتح لوحة الأرقام|Open numeric keypad/ })).toBeDisabled();
  await expect(other(page)).toBeDisabled();
  await expect(complete(page)).toBeDisabled();
  await page.keyboard.press("F8");
  await expect(dialog(page)).toHaveCount(0);
}

test("a reduced line must cover its original fixed discount before tender", async ({ request, page }) => {
  const { product, stats } = await ticket(request, page, "ar");
  await product.click();
  await page.getByRole("button", { name: /^صندوق / }).click();
  const discount = page.getByRole("button", { name: /^خصم مياه/ });
  await discount.click();
  await page.locator("#controlled-discount-value").fill("٤");
  await dialog(page).getByRole("button", { name: "تطبيق الخصم" }).click();
  await expect(page.locator(".till-amounts")).toContainText("52.00");
  await expect(other(page)).toBeEnabled();
  await page.getByRole("button", { name: /^إنقاص الكمية مياه/ }).click();
  await expect(page.locator(".till-amounts")).toContainText("50.00");
  await blocked(page);
  await expect(page.getByRole("alert").filter({ hasText: "مياه" })).toContainText("4.00");
  await discount.click();
  await expect(page.locator("#controlled-discount-value")).toHaveValue("4.00");
  await page.locator("#controlled-discount-value").fill("٢");
  await dialog(page).getByRole("button", { name: "تطبيق الخصم" }).click();
  await expect(other(page)).toBeEnabled();
  await exact(page).click();
  await page.keyboard.press("F8");
  await expect(page.locator("[data-receipt]")).toContainText("51.00");
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 51 });
});

for (const reload of [true, false]) {
  test("a resumed plain item requires the newly attached choice before tender · " + (reload ? "reload" : "same tab"), async ({ request, page }) => {
    const { requireChoice, stats } = await ticket(request, page, "ar");
    await page.getByRole("button", { name: "تعليق", exact: true }).click();
    const resume = page.getByRole("button", { name: /المعلّقة.*1/ });
    await expect(resume).toBeEnabled();
    await requireChoice(reload);
    await resume.click();
    await dialog(page).getByRole("button", { name: "المعلّقة", exact: true }).click();
    await expect(page.getByTestId("ticket-lines")).toContainText("مياه");
    await blocked(page);
    await page.getByRole("button", { name: /اختر الإضافات/ }).click();
    await dialog(page).getByRole("button", { name: /نعناع/ }).click();
    await dialog(page).getByRole("button", { name: /حفظ/ }).click();
    await expect(page.getByTestId("ticket-lines").getByRole("article")).toHaveCount(1);
    await expect(page.getByTestId("ticket-lines")).toContainText("نعناع");
    await expect(other(page)).toBeEnabled();
    await exact(page).click();
    await complete(page).click();
    await expect(page.locator("[data-receipt]")).toContainText("3.25");
    expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3.25 });
  });
}

test("changed options preserve counted cash and prevent F8 from posting", async ({ request, page }) => {
  const { requireChoice, stats } = await ticket(request, page, "en");
  await cash(page).fill("10");
  await expect(cash(page)).toHaveValue("10");
  await expect(complete(page)).toBeEnabled();
  const attempts: string[] = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/v1/orders")) attempts.push(r.url()); });
  await requireChoice();
  const clear = page.getByRole("button", { name: "Return cash and clear the amount" });
  await expect(clear).toBeEnabled();
  await clear.focus();
  await blocked(page);
  await expect(cash(page)).toHaveValue("10.00");
  await clear.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "I still have the cash" }).click();
  await expect(cash(page)).toHaveValue("10.00");
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  expect(attempts).toEqual([]);
});

test("changed options leave a recorded part reviewable but prevent another payment", async ({ request, page }) => {
  const { requireChoice } = await ticket(request, page, "en");
  await other(page).click();
  await dialog(page).getByRole("button", { name: "Cash", exact: true }).click();
  await page.locator("#split-amount").fill("1");
  await dialog(page).getByRole("button", { name: /Record payment/ }).click();
  await expect(dialog(page)).toHaveCount(0);
  await requireChoice();
  await expect(page.locator(".till-amounts")).toContainText("2.00");
  await expect(cash(page)).toBeDisabled();
  await other(page).click();
  const remove = dialog(page).getByRole("button", { name: /^Remove Cash .*1\.00/ });
  await expect(remove).toBeEnabled();
  await expect(dialog(page).getByRole("button", { name: "Card", exact: true })).toBeDisabled();
  await expect(page.locator("#split-amount")).toBeDisabled();
  await expect(dialog(page).getByRole("checkbox")).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: /Record payment/ })).toBeDisabled();
  await remove.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect(remove).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.locator(".till-amounts")).toContainText("2.00");
});

test("a new maximum lets the cashier remove excess choices one at a time", async ({ request, page }) => {
  const { product, requireChoice, headers } = await ticket(request, page, "en");
  const groupId = await requireChoice();
  await page.getByRole("button", { name: /^Delete Water/ }).click();
  await product.click();
  for (const name of ["Mint", "Lime", "Ice"]) await dialog(page).getByRole("button", { name: new RegExp("^" + name) }).click();
  await dialog(page).getByRole("button", { name: /Add to ticket/ }).click();
  await expect(other(page)).toBeEnabled();
  const changed = await request.patch(base + "/modifier-groups/" + groupId, {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { maxSelect: 1 },
  });
  expect(changed.ok(), await changed.text()).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId("ticket-lines")).toContainText("Mint");
  await blocked(page);
  await page.getByRole("button", { name: /Choose options/ }).click();
  const save = dialog(page).getByRole("button", { name: /Save/ });
  await expect(save).toBeDisabled();
  await dialog(page).getByRole("button", { name: "Ice" }).click();
  await expect(save).toBeDisabled();
  await dialog(page).getByRole("button", { name: "Lime" }).click();
  await save.click();
  await expect(other(page)).toBeEnabled();
  await expect(page.getByTestId("ticket-lines")).toContainText("Mint");
  await expect(page.getByTestId("ticket-lines")).not.toContainText(/Lime|Ice/);
});
