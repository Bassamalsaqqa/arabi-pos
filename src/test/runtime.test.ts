import { describe, expect, it } from "vitest";
import { cloneApiState, createClientId } from "@/utils/runtime";

describe("browser runtime compatibility", () => {
  it("creates unique client identifiers", () => {
    const ids = new Set(Array.from({ length: 100 }, () => createClientId()));
    expect(ids.size).toBe(100);
    expect([...ids].every((id) => id.length >= 20)).toBe(true);
  });

  it("clones JSON API state without sharing nested references", () => {
    const source = { settings: { locale: "ar" }, rows: [1, 2] };
    const cloned = cloneApiState(source);
    cloned.settings.locale = "en";
    cloned.rows.push(3);
    expect(source).toEqual({ settings: { locale: "ar" }, rows: [1, 2] });
  });
});
