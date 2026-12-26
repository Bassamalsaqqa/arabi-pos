import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function setup(page: Page, request: APIRequestContext, path: string) {
  const { session, headers } = await shop(request, "blank");
  const api = async (url: string, data?: object) => {
    const response = data
      ? await request.post(base + url, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } })
      : await request.get(base + url, { headers });
    expect(response.ok()).toBe(true);
    return (await response.json()).data;
  };
  const statuses: number[] = [];
  let first: { key: string | null; body: string | null };
  await page.route("**" + path, async route => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const key = await req.headerValue("idempotency-key");
    const body = req.postData();
    const response = await route.fetch();
    statuses.push(response.status());
    expect(!!key).toBe(true);
    if (statuses.length === 1) {
      expect(response.status()).toBe(201);
      first = { key, body };
      return route.abort("failed");
    }
    if (statuses.length === 2) expect(key === first.key && body === first.body).toBe(true);
    else expect(key !== first.key).toBe(true);
    await route.fulfill({ response });
  });
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  return { api, statuses, dialog, button, token: session.token };
}

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const viewport = ar ? { width: 320, height: 568 } : { width: 1280, height: 720 };

  test(`a lost cash expense reply cannot debit a new shift · ${locale}`, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const { api, statuses, token, dialog, button } = await setup(page, request, "/expenses");
    const drawer = await api("/cash-sessions", { openingFloat: 100 });
    const shift = "/cash-sessions/" + drawer.id;
    await visit(page, token, "/expenses", locale);
    const add = button(ar ? "تسجيل مصروف" : "Record expense");
    const review = button(ar ? "مراجعة المصروف" : "Review expense");
    const category = dialog.getByLabel(ar ? "نوع المصروف" : "Expense type");
    const amount = dialog.getByLabel(ar ? "المبلغ" : "Amount");
    const ref = dialog.getByLabel(ar ? /رقم الإيصال/ : /Receipt or transfer/);
    const note = dialog.getByLabel(ar ? "ملاحظة" : "Note");
    await add.click();
    await category.fill("Electricity");
    await amount.fill(ar ? "٧" : "7");
    await ref.fill("E-7");
    await button(ar ? "حفظ" : "Save").click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(note).toBeDisabled();
    await expect(category).toBeDisabled();
    await expect(dialog.getByRole("button", { name: ar ? "بطاقة" : "Card" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await review.click();
    await expect(ref).toHaveValue("E-7");
    await page.keyboard.press("Escape");

    const { review: snapshot } = await api(shift + "/stats");
    await api(shift + "/close", { review: snapshot, closingAmount: 93 });
    const next = await api("/cash-sessions", { openingFloat: 200 });
    await page.reload();
    await review.click();
    await expect(dialog.getByRole("alert")).toContainText(ar ? "الوردية الأصلية" : "original shift");
    await expect(amount).toHaveValue("7.00");
    await expect(amount).toBeDisabled();
    await expect(note).toHaveValue("");
    await button(ar ? "إعادة إرسال المصروف" : "Retry expense").click();
    await expect(dialog).toBeHidden();
    await expect(add).toBeEnabled();
    expect(statuses).toEqual([201, 200]);
    const rows = await api("/expenses");
    expect(rows).toMatchObject([{ category: "Electricity", reference: "E-7", amount: 7, note: null, cashSessionId: drawer.id }]);
    const events = await api(shift + "/events");
    expect(events.filter((e: { type: string }) => e.type === "expense")).toMatchObject([{ sourceId: rows[0].id, amount: -7 }]);
    const { content } = await api("/reports/accountant.csv");
    const postings = content.split(/\r?\n/).filter((row: string) => row.startsWith("expense-"));
    expect(postings).toEqual([expect.stringContaining(`,expense,${rows[0].id},,E-7,,${drawer.id},cash,ILS,-7.00`)]);
    expect(await api(shift + "/stats")).toMatchObject({ expenses: 7, expectedCash: 93 });
    expect(await api("/cash-sessions/" + next.id + "/stats")).toMatchObject({ expenses: 0, expectedCash: 200 });
  });

  test(`an unnumbered bill can be repeated only after confirmation · ${locale}`, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const { api, statuses, token, dialog, button } = await setup(page, request, "/supplier-bills");
    const supplier = await api("/suppliers", { name: "S" });
    await visit(page, token, "/supplier-bills", locale);
    const add = button(ar ? "فاتورة جديدة" : "New bill");
    const review = button(ar ? "مراجعة الفاتورة" : "Review bill");
    const amount = dialog.getByLabel(ar ? "الإجمالي" : "Total");
    const note = dialog.getByLabel(ar ? "ملاحظة" : "Note");
    const save = button(ar ? "حفظ" : "Save");
    await add.click();
    await amount.fill(ar ? "٤٠" : "40");
    await dialog.locator("summary").click();
    await expect(save).toBeEnabled();
    await save.evaluate(node => {
      const submit = node as HTMLButtonElement;
      submit.click();
      submit.click();
    });
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(note).toBeDisabled();
    await expect(dialog.getByRole("combobox")).toBeDisabled();
    await expect(dialog.getByLabel(ar ? "رقم الفاتورة" : "Invoice #")).toBeDisabled();
    await page.keyboard.press("Escape");
    await review.click();
    await expect(amount).toBeDisabled();
    await page.reload();
    await review.click();
    await expect(dialog.getByRole("combobox")).toHaveValue(supplier.id);
    await expect(dialog.getByRole("alert")).toContainText(ar ? "دون تكرار" : "duplicate");
    await expect(amount).toHaveValue("40.00");
    await expect(note).toHaveValue("");
    await button(ar ? "إعادة إرسال الفاتورة" : "Retry bill").click();
    await expect(dialog).toBeHidden();
    expect(statuses).toEqual([201, 200]);
    expect(await api("/supplier-bills")).toMatchObject([{ supplierId: supplier.id, invoiceNumber: null, note: null, remainingAmount: 40 }]);
    expect(await api("/supplier-bills/totals")).toMatchObject({ outstanding: 40, unpaid: 1 });

    await add.click();
    await expect(amount).toHaveValue("");
    await amount.fill("40");
    await save.click();
    await expect(dialog).toBeHidden();
    expect(statuses).toEqual([201, 200, 201]);
    expect(await api("/supplier-bills/totals")).toMatchObject({ outstanding: 80, unpaid: 2 });
  });
}
