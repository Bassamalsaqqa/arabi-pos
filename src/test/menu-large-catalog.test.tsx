import * as React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BasketCheck, Menu } from "../../menu/src/basket";
import * as menuUtils from "../../menu/src/menuUtils";
import * as searchKeyMod from "../../src/utils/searchKey";

const state = vi.hoisted(() => ({
  menu: undefined as Menu | undefined,
  check: vi.fn<(slug: string, basket: unknown, signal: AbortSignal) => Promise<BasketCheck>>(),
}));

vi.mock("../../menu/src/menuRequest", () => ({
  slug: "large-cafe",
  subscribeMenu: (receive: (menu: Menu) => void) => {
    if (state.menu) receive(state.menu);
    return () => {};
  },
}));

vi.mock("../../menu/src/menuApi", () => ({
  MenuUnavailable: class extends Error {},
  menuApi: {
    get: vi.fn(),
    check: (slug: string, basket: unknown, signal: AbortSignal) => state.check(slug, basket, signal),
  },
}));

function makeCatalog(categoriesCount = 6, perCategory = 10): Menu {
  return {
    slug: "large-cafe",
    defaultLocale: "ar",
    availability: { isOpen: true },
    serviceModes: ["pickup", "delivery", "dine_in"],
    simulation: false,
    whatsappNumber: "970599123456",
    store: {
      name: "Large Cafe",
      nameAr: "مقهى كبير",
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
    categories: Array.from({ length: categoriesCount }, (_, c) => ({
      key: `cat-${c}`,
      name: c === 0 ? "Hot" : `Category ${c}`,
      nameAr: c === 0 ? "مشروبات ساخنة" : `قسم ${c}`,
      products: Array.from({ length: perCategory }, (_, p) => {
        const idx = c * perCategory + p;
        return {
          key: `prod-${idx}`,
          name: idx === 0 ? "Tea" : idx === 1 ? "Hummus 12" : `Item ${idx}`,
          nameAr: idx === 0 ? "شاي" : idx === 1 ? "حمّص ١٢" : `صنف ${idx}`,
          description: `Description ${idx}`,
          descriptionAr: `وصف ${idx}`,
          price: 5 + (idx % 10),
          unit: "piece",
          imageUrl: `https://cdn.example.com/images/item-${idx}.png`,
          thumbnailUrl: `https://cdn.example.com/images/item-${idx}-thumb.webp`,
          modifierGroups: [],
        };
      }),
    })),
  };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  state.menu = makeCatalog();
  state.check.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  Element.prototype.scrollIntoView = () => {};
  window.requestAnimationFrame = callback => { callback(0); return 0; };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("public menu large-catalog indexing and interaction efficiency", () => {
  it("keeps both decorative cues compact and out of the product button names", async () => {
    state.menu = makeCatalog(1, 2);
    state.menu.categories[0].products[0].modifierGroups = [{
      key: "milk", name: "Milk", selectionType: "single", required: true,
      options: [{ key: "oat", name: "Oat", priceDelta: 1 }],
    }];
    const { default: App } = await import("../../menu/src/App");
    render(<App />);

    const tea = screen.getByRole("button", { name: /شاي/ });
    const hummus = screen.getByRole("button", { name: /حمّص/ });
    const options = tea.querySelector(".cue.opts");
    const add = hummus.querySelector(".cue:not(.opts)");
    for (const cue of [options, add]) {
      expect(cue).toHaveAttribute("aria-hidden", "true");
      expect(cue!.querySelectorAll("*")).toHaveLength(1);
    }
    expect(options!.querySelector("path")!.getAttribute("d")).not.toEqual(add!.querySelector("path")!.getAttribute("d"));
  });

  it("indexes search lazily, skips unrelated URL/price work on browse interactions, and preserves Arabic matching", async () => {
    const searchSpy = vi.spyOn(searchKeyMod, "searchKey");
    const urlSpy = vi.spyOn(menuUtils, "safeHttpsUrl");
    const formatSpy = vi.spyOn(menuUtils, "formatMenuNumber");

    const { default: App } = await import("../../menu/src/App");
    const { container } = render(<App />);

    // 60 products × (imageUrl + thumbnailUrl) = 120 URL checks once; zero lazy search indexing on mount.
    expect(searchSpy).toHaveBeenCalledTimes(0);
    expect(urlSpy).toHaveBeenCalledTimes(122);
    expect(formatSpy).toHaveBeenCalledTimes(60);

    // Scrolling across categories does not re-validate product image URLs or reformat prices.
    const sections = Array.from(container.querySelectorAll<HTMLElement>(".category"));
    let scrollIdx = 0;
    sections.forEach((section, i) => {
      vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, (i - scrollIdx) * 800, 390, 800));
    });
    const productUrlCalls = () => urlSpy.mock.calls.filter(([value]) => Boolean(value)).length;
    urlSpy.mockClear();
    formatSpy.mockClear();
    for (let i = 1; i <= 4; i++) {
      scrollIdx = i;
      fireEvent.scroll(window);
    }
    expect(productUrlCalls()).toBe(0);
    expect(formatSpy).toHaveBeenCalledTimes(0);
    expect(screen.getByRole("link", { name: "قسم 4" })).toHaveAttribute("aria-current", "location");

    // Service mode and view layout toggles skip product URL validation and price formatting.
    fireEvent.click(screen.getByRole("button", { name: "توصيل" }));
    fireEvent.click(screen.getByRole("button", { name: "عرض قائمة" }));
    expect(productUrlCalls()).toBe(0);
    expect(formatSpy).toHaveBeenCalledTimes(0);
    expect(container.querySelector(".items.list")).not.toBeNull();

    // Adding an item only formats the picker/basket UI and affected product, not all 60 items.
    fireEvent.click(container.querySelector<HTMLButtonElement>("button.item")!);
    expect(productUrlCalls()).toBe(2);
    expect(formatSpy).toHaveBeenCalledTimes(2);
    formatSpy.mockClear();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /أضف للطلب/ }));
    expect(formatSpy.mock.calls.length).toBeLessThanOrEqual(2);

    // All-categories picker uses lazy cached group search text without calling searchKey on open.
    const nav = container.querySelector("nav")!;
    Object.defineProperty(nav, "scrollWidth", { value: 1200, configurable: true });
    fireEvent.resize(window);
    searchSpy.mockClear();
    fireEvent.click(container.querySelector<HTMLButtonElement>(".all-cats-btn")!);
    expect(searchSpy).toHaveBeenCalledTimes(0);
    const catDialog = screen.getByRole("dialog", { name: "كل الأقسام" });
    const catSearch = within(catDialog).getByRole("searchbox", { name: "البحث في الأقسام" });
    fireEvent.change(catSearch, { target: { value: "ساخنة" } });
    expect(searchSpy).toHaveBeenCalledTimes(13);
    expect(within(catDialog).getByRole("status")).toHaveTextContent("1 قسم");
    searchSpy.mockClear();
    fireEvent.change(catSearch, { target: { value: "قسم 2" } });
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(within(catDialog).getByRole("status")).toHaveTextContent("1 قسم");
    fireEvent.click(within(catDialog).getByRole("button", { name: "إغلاق" }));

    // Search semantics: category match returns entire category; diacritics/digits match; cross-field does not.
    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    fireEvent.change(searchInput, { target: { value: "ساخنة" } });
    expect(container.querySelectorAll("button.item")).toHaveLength(10);

    // First query that misses category name populates product search cache once; subsequent queries call searchKey once.
    fireEvent.change(searchInput, { target: { value: "حمص 12" } });
    expect(container.querySelectorAll("button.item")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /حمّص ١٢/ })).toBeVisible();

    searchSpy.mockClear();
    fireEvent.change(searchInput, { target: { value: "hot tea" } });
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("button.item")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("لم نجد صنفًا مطابقًا");

    searchSpy.mockClear();
    fireEvent.change(searchInput, { target: { value: "   " } });
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("button.item")).toHaveLength(60);
  }, 20000);

  it("invalidates cached search text and media URLs when refresh replaces catalog entries", async () => {
    const { default: App } = await import("../../menu/src/App");
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: /شاي/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /أضف للطلب/ }));

    // Prime search cache for the original item name.
    const searchInput = screen.getByRole("searchbox", { name: "البحث في القائمة" });
    fireEvent.change(searchInput, { target: { value: "شاي" } });
    expect(screen.getByRole("button", { name: /شاي/ })).toBeVisible();
    fireEvent.change(searchInput, { target: { value: "" } });

    const updatedCatalog = makeCatalog();
    const tea = updatedCatalog.categories[0].products[0];
    updatedCatalog.categories[0].products[0] = {
      ...tea,
      name: "Mint Infusion",
      nameAr: "نعناع طازج",
      price: 9.5,
      imageUrl: "https://cdn.example.com/images/mint.png",
      thumbnailUrl: "https://cdn.example.com/images/mint-thumb.webp",
    };
    state.check.mockResolvedValue({ ...updatedCatalog, unavailable: [] });

    fireEvent.click(screen.getByRole("button", { name: /مراجعة الطلب/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /واتساب/ }));
    await screen.findByText(/تغيّرت تفاصيل الطلب/);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "إغلاق" }));

    // Old name no longer matches; new name and updated price appear immediately.
    fireEvent.change(searchInput, { target: { value: "شاي" } });
    expect(screen.queryByRole("button", { name: /شاي/ })).toBeNull();
    fireEvent.change(searchInput, { target: { value: "نعناع" } });
    const refreshed = screen.getByRole("button", { name: /نعناع طازج/ });
    expect(refreshed).toBeVisible();
    expect(refreshed).toHaveTextContent("9.50");
    expect(refreshed.querySelector("img")).toHaveAttribute("src", "https://cdn.example.com/images/mint-thumb.webp");
  });
});
