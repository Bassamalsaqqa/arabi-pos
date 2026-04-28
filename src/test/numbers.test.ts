import { describe, expect, it } from "vitest";
import { formatDateTime } from "@/i18n/I18nProvider";
import { formatNumber, toWesternDigits } from "@/utils/numbers";

const nonWesternDigitPattern = /[\u0660-\u0669\u06f0-\u06f9]/;

describe("number utilities", () => {
  it("normalizes Arabic-Indic digits to Western digits", () => {
    expect(toWesternDigits("\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u0660")).toBe("1234567890");
  });

  it("normalizes Persian digits to Western digits", () => {
    expect(toWesternDigits("\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9\u06f0")).toBe("1234567890");
  });

  it("formats Arabic locale numbers with Western digits", () => {
    const formatted = formatNumber(12345.67, "ar");

    expect(formatted).toMatch(/[0-9]/);
    expect(formatted).not.toMatch(nonWesternDigitPattern);
  });

  it("formats Arabic date/time values with Western digits", () => {
    const formatted = formatDateTime("2026-04-28T12:34:00.000Z", "ar");

    expect(formatted).toMatch(/[0-9]/);
    expect(formatted).not.toMatch(nonWesternDigitPattern);
  });
});
