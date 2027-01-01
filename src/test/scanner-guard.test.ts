import { cleanup, createEvent, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useScannerGuard } from "@/hooks/useScannerGuard";

let field: HTMLInputElement;
let time: number;

beforeEach(() => {
  vi.useFakeTimers();
  time = 0;
  field = document.createElement("input");
  field.inputMode = "decimal";
  document.body.append(field);
  field.focus();
});

afterEach(() => {
  cleanup();
  field.remove();
  vi.useRealTimers();
});

// Advance both the reset timer and the event clock. jsdom doesn't insert text on keydown.
function press(key: string, gap = 5, code = "Digit") {
  time += gap;
  vi.advanceTimersByTime(gap);
  const event = createEvent.keyDown(field, { key, code: key.length === 1 ? code + key : key });
  Object.defineProperty(event, "timeStamp", { value: time });
  const allowed = fireEvent(field, event);
  if (allowed && key.length === 1) {
    field.setRangeText(key, field.selectionStart!, field.selectionEnd!, "end");
    fireEvent.input(field);
  }
  return allowed;
}

it.each([
  ["", "000003", "Enter", 5, 180],
  ["10.00", "000003", "Tab", 180, 5],
  ["10.00", "٠٠٠٠٠٣", "Enter", 120, 120],
  ["", "000003", "Enter", 220, 180],
] as const)("restores %s after %s and %s with delays of %i and %i ms", (original, digits, suffix, middle, end) => {
  const { result } = renderHook(useScannerGuard);
  field.value = original;
  field.select();
  for (const [index, digit] of [...digits].entries()) press(digit, index === 3 ? middle : 5);
  expect(field).toHaveValue(digits);
  expect(result.current.warning).toBeUndefined();
  expect(press(suffix, end)).toBe(false);
  expect(field).toHaveValue(original);
  expect(result.current.warning?.key).toBe("pos.scan.wrongField");
});

it.each([
  ["007", "Enter", ""], ["07", "Tab", ""], ["٠٠٧", "Tab", "10.00"],
] as const)("rejects a rapid whole-field %s with a delayed %s", (digits, suffix, original) => {
  const { result } = renderHook(useScannerGuard);
  field.value = original;
  field.select();
  // WebKit recorded 47 ms, 8 ms and 73 ms between 0, 0, 7 and Enter.
  for (const [i, digit] of [...digits].entries()) press(digit, [0, 47, 8][i]);
  expect(press(suffix, 73)).toBe(false);
  expect(field).toHaveValue(original);
  expect(result.current.warning?.key).toBe("pos.scan.wrongField");
});

it.each([
  ["100", 47, 8, 73], ["007", 70, 8, 73], ["007", 47, 70, 73], ["007", 250, 8, 73],
] as const)("allows manual %s with gaps of %i, %i and %i ms", (digits, first, second, suffix) => {
  const { result } = renderHook(useScannerGuard);
  for (const [i, digit] of [...digits].entries()) press(digit, [0, first, second][i]);
  expect(press("Enter", suffix)).toBe(true);
  expect(field).toHaveValue(digits);
  expect(result.current.warning).toBeUndefined();
});

it("leaves an unsuffixed edit alone and does not undo a replacement paste", () => {
  renderHook(useScannerGuard);
  for (const digit of "000003") press(digit);
  expect(field).toHaveValue("000003");
  field.select();
  fireEvent.paste(field);
  fireEvent.input(field, { target: { value: "000007" }, inputType: "insertFromPaste" });
  expect(press("Tab")).toBe(true);
  expect(field).toHaveValue("000007");
});

it("allows a slower zero-padded entry even within the half-second window", () => {
  renderHook(useScannerGuard);
  for (const digit of "000003") press(digit, 70);
  expect(press("Enter", 70)).toBe(true);
  expect(field).toHaveValue("000003");
});

it("keeps a fractional tail typed after a pause", () => {
  renderHook(useScannerGuard);
  press("0");
  press(".");
  press("0", 180);
  press("5");
  expect(press("Tab")).toBe(true);
  expect(field).toHaveValue("0.05");
});

it.each([70, 120, 550])("accepts a numpad continuation across a %i ms pause", pause => {
  const { result } = renderHook(useScannerGuard);
  field.value = "10.00";
  field.select();
  for (const [i, digit] of [..."1000"].entries()) press(digit, i === 1 ? pause : 35, "Numpad");
  expect(press("Tab")).toBe(true);
  expect(field).toHaveValue("1000");
  expect(result.current.warning).toBeUndefined();
});

it.each([
  ["", "96385074", "Enter", 5, 5],
  ["3.00", "96385074", "Tab", 70, 120],
  ["10.00", "96385074", "Enter", 180, 320],
  ["1.05", "٩٦٣٨٥٠٧٤", "Enter", 120, 5],
  ["2", "123456", "Tab", 5, 5],
  ["", "4006381333931", "Tab", 5, 5],
] as const)("protects amount %j from numpad %s + %s (middle %i ms, suffix %i ms)", (original, digits, suffix, middle, end) => {
  const { result } = renderHook(useScannerGuard);
  field.value = original;
  field.select();
  for (const [i, digit] of [...digits].entries()) press(digit, i === 4 ? middle : 5, "Numpad");
  expect(press(suffix, end)).toBe(false);
  expect(field).toHaveValue(original);
  expect(field).toHaveFocus();
  expect(result.current.warning?.key).toBe("pos.scan.wrongField");
});

it.each([
  ["12000", 5], ["12000.50", 5], ["1.125", 5], ["96385074.00", 70],
] as const)("allows a manual numpad amount %s with %i ms gaps", (digits, gap) => {
  const { result } = renderHook(useScannerGuard);
  for (const digit of digits) press(digit, gap, "Numpad");
  expect(press("Tab")).toBe(true);
  expect(field).toHaveValue(digits);
  expect(result.current.warning).toBeUndefined();
});

it.each(["96385074", "4006381333931", "036000291452"])("blocks a steady 70ms numpad wedge %s", digits => {
  const { result } = renderHook(useScannerGuard);
  for (const digit of digits) press(digit, 70, "Numpad");
  expect(press("Tab", 70)).toBe(false);
  expect(field).toHaveValue("");
  expect(result.current.warning?.key).toBe("pos.scan.wrongField");
});

it.each(["Digit", "Numpad"])("protects selected cents from a rapid 07 on %s", code => {
  const { result } = renderHook(useScannerGuard);
  field.value = "10.00";
  field.setSelectionRange(3, 5);
  press("0", 5, code);
  press("7", 5, code);
  expect(press("Tab", 73)).toBe(false);
  expect(field).toHaveValue("10.00");
  expect(result.current.warning?.key).toBe("pos.scan.wrongField");
});
