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
function press(key: string, gap = 5) {
  time += gap;
  vi.advanceTimersByTime(gap);
  const event = createEvent.keyDown(field, { key, code: key.length === 1 ? "Digit" + key : key });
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
