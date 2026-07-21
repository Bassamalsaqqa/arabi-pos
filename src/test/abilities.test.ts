import { describe, expect, it } from "vitest";
import { hasAbility, routeAbilities } from "@/app/abilities";

describe("frontend abilities", () => {
  it("allows owners with the wildcard ability", () => {
    expect(hasAbility(["*"], routeAbilities["/settings"])).toBe(true);
  });

  it("allows only explicitly granted protected capabilities", () => {
    const cashier = ["pos.sell", "inventory.read"];

    expect(hasAbility(cashier, routeAbilities["/pos"])).toBe(true);
    expect(hasAbility(cashier, routeAbilities["/reports"])).toBe(false);
    expect(hasAbility(cashier, routeAbilities["/users"])).toBe(false);
  });

  it("allows authenticated routes without a required ability", () => {
    expect(hasAbility([])).toBe(true);
  });
});
