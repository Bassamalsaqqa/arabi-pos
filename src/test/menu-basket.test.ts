import { describe, expect, it } from "vitest";
import { amount, compose, reconcile, validLine, type BasketCheck, type Line, type Product } from "../../menu/src/basket";
import { cappedWhatsAppUrl } from "../../menu/src/menuUtils";

const milk = { name: "No milk", key: "milk", priceDelta: -0.25, nameAr: "بدون حليب" };
const group = { key: "size", name: "Milk", selectionType: "single" as const, required: true, options: [milk] };
const tea: Product = { name: "Tea", nameAr: "شاي", key: "tea", unit: "piece", modifierGroups: [group], price: 3 };
const cup: Line = { id: "1", quantity: 2, product: tea, choices: [milk] };
function snapshot(product = tea): BasketCheck {
  return {
    slug: "cafe", store: { name: "Cafe", nameAr: "مقهى", currency: "ILS",
      theme: { primary: "#123456", background: "#eeeeee", text: "#333333", accent: "#444444", surface: "#eeeeee" } },
    categories: [{ key: "1", name: "Drinks", products: [product] }], unavailable: [], defaultLocale: "ar",
    serviceModes: ["pickup", "dine_in"], availability: { isOpen: true }, simulation: false, whatsappNumber: "970599123456",
  };
}
describe("public request integrity", () => {
  it("keeps every long Arabic line, price and disclaimer together for manual copying", () => {
    const source = Array.from({ length: 30 }, (_, i) => ({
      ...cup, id: String(i), product: { ...tea, nameAr: "شاي بالنعناع " + "طازج ".repeat(20) + i },
    }));
    const text = compose(source, snapshot(), "ar", "dine_in", "12")!;
    expect(compose(source, { ...snapshot(), simulation: true, whatsappNumber: null }, "ar", "dine_in", "12")).toBeNull();
    expect(text).toContain("طاولة 12");
    expect(text).toContain("30. 2 × شاي");
    expect(text.match(/بدون حليب/g)).toHaveLength(30);
    expect(text).toContain("165.00");
    expect(text).toContain("تأكيد المتجر");
    expect(cappedWhatsAppUrl("970599123456", text)).toBeNull();
    expect(compose([...source, cup], snapshot(), "ar", "pickup")).toBeNull();
    expect(compose([cup], snapshot(), "ar", "pickup", "12")).not.toContain("طاولة");
    expect(compose([cup], snapshot(), "ar", "delivery")).toBeNull();
  });

  it("rejects zero, fractional or excessive quantities, invalid choices and negative totals", () => {
    expect(validLine({ ...cup, quantity: 99 })).toBe(true);
    for (const quantity of [0, -1, 1.2, 100, Infinity]) expect(validLine({ ...cup, quantity })).toBe(false);
    expect(validLine({ ...cup, choices: [] })).toBe(false);
    expect(validLine({ ...cup, choices: [milk, milk] })).toBe(false);
    expect(validLine({ ...cup, product: { ...tea, price: .24 } })).toBe(false);
    expect(validLine({ ...cup, product: { ...tea, price: 9999999999.99 } })).toBe(false);
    expect(amount(cup)).toBe(550);
  });

  it("requires a new confirmation after a price change and new selections after an option change", () => {
    const changed = snapshot({ ...tea, modifierGroups: [{ ...group, options: [{ ...milk, priceDelta: 0.1 }] }] });
    const rows = reconcile([cup], changed);
    expect(rows[0]).toMatchObject({ issue: "price", previous: 550 });
    expect(compose(rows, changed, "en", "pickup")).toBeNull();
    expect(compose(reconcile(rows, changed), changed, "en", "pickup")).toContain("6.20");
    const required = { ...group, key: "sugar", options: [{ key: "less", name: "Less sugar", priceDelta: 0 }] };
    for (const product of [
      { ...tea, unit: "kg" }, { ...tea, modifierGroups: [] }, { ...tea, modifierGroups: [group, required] },
    ]) {
      expect(reconcile([cup], snapshot(product))[0].issue).toBe("options");
    }
    expect(reconcile([cup], { ...snapshot(), unavailable: ["tea"] })[0].issue).toBe("stock");
    expect(reconcile([cup], { ...snapshot(), categories: [] })[0].issue).toBe("missing");
  });

  it("includes the pricing unit when requesting goods sold by weight", () => {
    const line = { ...cup, product: { ...tea, unit: "kg" } };
    expect(compose([line], snapshot(), "en", "pickup")).toContain("2 kg × Tea");
    expect(compose([line], snapshot(), "ar", "pickup")).toContain("2 كغم × شاي");
  });
});
