import { expect, test } from "@playwright/test";
import { prepare } from "./till";

test("short zero-prefixed scans restore cash and consume Enter or Tab", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  const cash = page.locator("#cash-received");
  await cash.focus();
  await page.keyboard.type("007");
  await page.keyboard.press("Enter");
  await expect(cash).toHaveValue("");
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await expect(page.getByText("Scan in product search. No payment was recorded.")).toBeVisible();

  await page.keyboard.type("07");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("");
  await expect(cash).toBeFocused();

  await cash.fill("10.00");
  await cash.selectText();
  await page.keyboard.type("007");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("10.00");
  await expect(cash).toBeFocused();
  await expect(page.getByTestId("change-due")).toContainText("7.00");
  await page.keyboard.press("F9");
  await page.keyboard.type("10");
  await page.keyboard.press("Tab");
  await expect(page.locator(".till-products [data-barcode]")).toHaveValue("10");
  await expect(cash).toHaveValue("10.00");
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

test("cash entry keeps fast amounts, keypad digits and pasted text and allows Tab", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  const cash = page.locator("#cash-received");
  for (const [text, expected] of [["10", "10"], ["100", "100"], ["1.05", "1.05"], ["١٫٠٥", "1.05"]]) {
    await cash.fill("");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect(cash).toHaveValue(expected);
  }
  await cash.fill("1.");
  await page.keyboard.press("End");
  await page.keyboard.type("05");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("1.05");
  await expect(cash).not.toBeFocused();

  await cash.fill("");
  // Chromium maps Shift+Numpad0 to Insert. Send Num Lock digits as keypad events.
  await cash.focus();
  const keypad = await page.context().newCDPSession(page);
  try {
    for (const digit of "1000") {
      const key = { key: digit, code: "Numpad" + digit, isKeypad: true, windowsVirtualKeyCode: 96 + Number(digit) };
      await keypad.send("Input.dispatchKeyEvent", { ...key, type: "keyDown", text: digit });
      await keypad.send("Input.dispatchKeyEvent", { ...key, type: "keyUp" });
    }
  } finally { await keypad.detach(); }
  await expect(cash).toHaveValue("1000");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("1000");
  await expect(cash).not.toBeFocused();

  await cash.fill("007");
  await cash.selectText();
  await page.keyboard.press("ControlOrMeta+c");
  await cash.fill("");
  await page.keyboard.press("ControlOrMeta+v");
  await page.keyboard.press("Tab");
  await expect(cash).toHaveValue("007");
  await expect(cash).not.toBeFocused();
  expect(await stats()).toMatchObject({ orders: 0 });
});

test("F9 isolates a scan in a PIN dialog and an intentional fast PIN still works", async ({ page, request }) => {
  const { post } = await prepare(request, page);
  await post("/users", { username: "rana", name: "Rana", password: "new-login-test", pin: "0123", role: "cashier" });
  await page.getByTitle("Switch employee").click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#staff-choice").selectOption({ label: "Rana · rana" });
  const pin = dialog.locator("#staff-pin");
  await pin.focus();
  await page.keyboard.press("F9");
  await page.keyboard.type("0123");
  await page.keyboard.press("Enter");
  await expect(pin).toHaveValue("");
  await page.keyboard.type("0123");
  await page.keyboard.press("Tab");
  await expect(pin).toHaveValue("0123");
  await expect(dialog.getByRole("button", { name: "Confirm" })).toBeFocused();
});
