import { describe, expect, it } from "vitest";
import { cappedWhatsAppUrl, formatMenuNumber, modifierSelectionsValid, safeTableCode } from "../../menu/src/menuUtils";

describe("online menu boundary helpers", () => {
  it("formats Arabic locale values with Western digits", () => {
    expect(formatMenuNumber(12345.67, "ar")).toMatch(/[0-9]/);
    expect(formatMenuNumber(12345.67, "ar")).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
  });

  it("sanitizes bounded table identifiers", () => {
    expect(safeTableCode("T-12<script>" )).toBeUndefined();
    expect(safeTableCode("طاولة" )).toBeUndefined();
    expect(safeTableCode("A-١٢۳" )).toBe("A-123");
    expect(safeTableCode("123456789012345678901234")).toBeUndefined();
  });

  it("never truncates a request or links to a malformed destination", () => {
    expect(cappedWhatsAppUrl("+970 599-123456", "x".repeat(4000))).toBeNull();
    expect(cappedWhatsAppUrl("97059oops123456", "طلب")).toBeNull();
    expect(cappedWhatsAppUrl("9705991234567899", "طلب")).toBeNull();
    const url = cappedWhatsAppUrl("+٩٧٠ ۵۹۹-١٢٣٤٥٦", "طلب & إنهاء");
    expect(url).toMatch(/^https:\/\/wa\.me\/970599123456\?text=/);
    expect(new URL(url!).searchParams.get("text")).toBe("طلب & إنهاء");
  });

  it("enforces required and minimum modifier selections", () => {
    const groups = [{ key: "size", required: true, minSelect: 1 }, { key: "toppings", required: false, minSelect: 2 }];
    expect(modifierSelectionsValid(groups, { size: [{}], toppings: [{}] })).toBe(false);
    expect(modifierSelectionsValid(groups, { size: [{}], toppings: [{}, {}] })).toBe(true);
  });
});

it("blocks extra options beyond the same single and multiple limits as the till", () => {
  const groups = [{ key: "size", required: true, selectionType: "single" as const }, { key: "toppings", required: false, maxSelect: 1 }];
  expect(modifierSelectionsValid(groups, { size: [{}], toppings: [{}, {}] })).toBe(false);
  expect(modifierSelectionsValid(groups, { size: [{}, {}] })).toBe(false);
});
