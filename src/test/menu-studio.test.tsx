import * as React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Menu } from "../../menu/src/basket";
import { safeHttpsUrl } from "../../menu/src/menuUtils";

const state = vi.hoisted(() => ({ menu: undefined as Menu | undefined }));

vi.mock("../../menu/src/menuRequest", () => ({
  slug: "studio-cafe",
  subscribeMenu: (receive: (menu: Menu) => void) => {
    if (state.menu) receive(state.menu);
    return () => {};
  },
}));

const sampleMenu: Menu = {
  slug: "studio-cafe",
  defaultLocale: "ar",
  availability: { isOpen: true },
  serviceModes: ["pickup", "delivery"],
  simulation: false, whatsappNumber: "970599123456",
  store: {
    name: "Studio Cafe",
    nameAr: "مقهى الستوديو",
    currency: "ILS",
    address: "Ramallah",
    theme: {
      primary: "#241e3a",
      accent: "#d9ceff",
      background: "#f2f2f7",
      surface: "#ffffff",
      text: "#221f35",
    },
  },
  categories: [
    {
      key: "drinks",
      name: "Drinks",
      nameAr: "مشروبات",
      products: [
        {
          key: "coffee",
          name: "Cardamom coffee",
          nameAr: "قهوة بالهيل",
          price: 6,
          unit: "piece",
          modifierGroups: [{
            key: "milk",
            name: "Milk",
            nameAr: "الحليب",
            selectionType: "single",
            required: true,
            minSelect: 1,
            maxSelect: 1,
            options: [{ key: "oat", name: "Oat", nameAr: "شوفان", priceDelta: 1 }],
          }],
        },
        {
          key: "water",
          name: "Water",
          nameAr: "ماء",
          price: 3,
          unit: "piece",
          modifierGroups: [],
        },
      ],
    },
    {
      key: "food",
      name: "Food",
      nameAr: "طعام",
      products: [
        {
          key: "falafel",
          name: "Falafel",
          nameAr: "فلافل",
          price: 8,
          unit: "piece",
          modifierGroups: [],
        },
      ],
    },
  ],
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  state.menu = sampleMenu;
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.classList.remove("dark");
  // jsdom does not implement HTMLDialogElement.showModal/close or scrollIntoView.
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  Element.prototype.scrollIntoView = () => {};
  window.requestAnimationFrame = callback => {
    callback(0);
    return 0;
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.classList.remove("dark");
});

describe("public menu Studio helpers and interactions", () => {
  it("allows only clean https URLs without credentials or control characters", () => {
    expect(safeHttpsUrl("https://cdn.example.com/logo.png")).toBe("https://cdn.example.com/logo.png");
    expect(safeHttpsUrl("http://cdn.example.com/logo.png")).toBeUndefined();
    expect(safeHttpsUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeHttpsUrl("https://user:pass@cdn.example.com/logo.png")).toBeUndefined();
    expect(safeHttpsUrl("https://cdn.example.com/a b.png")).toBeUndefined();
    expect(safeHttpsUrl("https://cdn.example.com/a\nb.png")).toBeUndefined();
    expect(safeHttpsUrl("")).toBeUndefined();
  });

  it("renders a calm skeleton without fake products while loading", async () => {
    state.menu = undefined;
    const { default: App } = await import("../../menu/src/App");
    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent("تحميل القائمة");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("toggles dark mode class, grid/list layout, category picker, and zero arrow icons", async () => {
    const { default: App } = await import("../../menu/src/App");
    const { container } = render(<App />);

    // Merchant-first identity, no Arabi branding in customer header
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("مقهى الستوديو");
    expect(container.querySelector("header")?.textContent).not.toMatch(/Arabi|عربي/i);

    // No arrow or chevron icons anywhere in the storefront
    const arrowIcons = container.querySelectorAll(
      "svg.lucide-chevron-up, svg.lucide-chevron-down, svg.lucide-chevron-left, svg.lucide-chevron-right, " +
      "svg.lucide-arrow-up, svg.lucide-arrow-down, svg.lucide-arrow-left, svg.lucide-arrow-right",
    );
    expect(arrowIcons).toHaveLength(0);

    // Dark mode toggles root .dark class for Arabi HSL tokens
    const darkToggle = screen.getByRole("button", { name: "الوضع الداكن" });
    fireEvent.click(darkToggle);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("menu-theme")).toBe("dark");

    // Grid / List toggle updates class and persists preference
    const listToggle = screen.getByRole("button", { name: "عرض قائمة" });
    fireEvent.click(listToggle);
    expect(listToggle).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem("menu-view")).toBe("list");
    expect(container.querySelector(".items.list")).not.toBeNull();

    // All-categories picker filters and jumps cleanly when the strip overflows.
    expect(screen.queryByRole("button", { name: "كل الأقسام" })).toBeNull();
    Object.defineProperty(screen.getByRole("navigation"), "scrollWidth", { value: 600 });
    fireEvent.resize(window);
    fireEvent.click(screen.getByRole("button", { name: "كل الأقسام" }));
    const dialog = screen.getByRole("dialog", { name: "كل الأقسام" });
    const filterInput = within(dialog).getByRole("searchbox", { name: "البحث في الأقسام" });
    fireEvent.change(filterInput, { target: { value: "طعام" } });
    expect(within(dialog).getByRole("status")).toHaveTextContent("1 قسم");
    fireEvent.click(within(dialog).getByRole("button", { name: /طعام/ }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "طعام" })).toHaveFocus();
  });

  it("keeps a short menu quiet and tracks manual scrolling on longer menus", async () => {
    state.menu = { ...sampleMenu, serviceModes: ["pickup"] };
    localStorage.setItem("menu-locale", "en");
    const { default: App } = await import("../../menu/src/App");
    const { container } = render(<App />);
    expect(screen.getByText("Pickup")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pickup" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to top" })).toBeNull();

    const food = container.querySelector("#group-food")!;
    let top = window.innerHeight;
    vi.spyOn(food, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 320, 900));
    fireEvent.resize(window);
    expect(screen.getByRole("link", { name: "Drinks" })).toHaveAttribute("aria-current", "location");
    top = 0;
    fireEvent.scroll(window);
    expect(screen.getByRole("link", { name: "Food" })).toHaveAttribute("aria-current", "location");
    fireEvent.click(screen.getByRole("button", { name: "Back to top" }));
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("shows added quantity badge and keeps modifier stepper LTR with screen-reader description", async () => {
    const { default: App } = await import("../../menu/src/App");
    render(<App />);

    const coffee = screen.getByRole("button", { name: /قهوة بالهيل/ });
    fireEvent.click(coffee);
    const dialog = screen.getByRole("dialog", { name: "قهوة بالهيل" });
    expect(dialog.querySelector(".stepper")).toHaveAttribute("dir", "ltr");
    fireEvent.click(within(dialog).getByRole("radio", { name: /شوفان/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "زيادة الكمية" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /أضف للطلب/ }));

    expect(coffee.querySelector(".added-badge")).toHaveTextContent("2");
    expect(coffee).toHaveAccessibleDescription("في الطلب: 2");
  });
});
