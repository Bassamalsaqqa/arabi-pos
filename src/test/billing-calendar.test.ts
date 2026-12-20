import { describe, it, expect } from "vitest";
import { anniversary } from "@/utils/billing";

describe("contract anniversaries in the platform calendar", () => {
  it("keeps the intended day in the months after a short February", () => {
    expect(anniversary("2024-01-31", "monthly")).toBe("2024-02-29");
    expect(anniversary("2024-02-29", "monthly", "2024-01-31")).toBe("2024-03-31");
    expect(anniversary("2025-02-28", "monthly", "2024-01-31")).toBe("2025-03-31");
    expect(anniversary("2025-02-16", "monthly", "2024-01-31")).toBe("2025-03-16");
  });
  it("handles year boundaries and returns to leap day", () => {
    expect(anniversary("2027-12-31", "monthly")).toBe("2028-01-31");
    expect(anniversary("2024-02-29", "yearly")).toBe("2025-02-28");
    expect(anniversary("2027-02-28", "yearly", "2024-02-29")).toBe("2028-02-29");
  });
  it("leaves empty or impossible dates unquoted", () => {
    expect(anniversary("", "monthly")).toBe("");
    expect(anniversary("2025-02-29", "monthly")).toBe("");
  });
});
