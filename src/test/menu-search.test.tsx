import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "../../menu/src/App";
import type { Menu } from "../../menu/src/basket";

vi.mock("../../menu/src/menuRequest", () => ({
  slug: "cafe",
  subscribeMenu: (receive: (menu: Menu) => void) => receive({
    slug: "cafe", defaultLocale: "ar", availability: { isOpen: true }, serviceModes: ["pickup"],
    categories: [], simulation: false, whatsappNumber: "970599123456",
    store: { name: "Cafe", currency: "ILS", theme: {
      primary: "#123456", background: "#eeeeee", text: "#333333", accent: "#444444", surface: "#eeeeee",
    } },
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("menu-locale");
});

it.each(["ar", "en"] as const)("the menu search icon activates the field independently of Clear · %s", locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("menu-locale", locale);
  render(<App />);
  const input = screen.getByRole<HTMLInputElement>("searchbox", { name: locale === "ar" ? "البحث في القائمة" : "Search the menu" });
  fireEvent.change(input, { target: { value: "Tea" } });
  const clear = screen.getByRole("button", { name: locale === "ar" ? "مسح البحث" : "Clear search" });
  const label = input.labels?.[0];
  expect(label).toBeInTheDocument();
  expect(label).not.toContainElement(clear);
  const activated = vi.fn();
  input.addEventListener("click", activated);
  fireEvent.click(label!.querySelector("svg")!);
  expect(activated).toHaveBeenCalledOnce();
  expect(input).toHaveValue("Tea");
  fireEvent.click(clear);
  expect(input).toHaveFocus();
  expect(input).toHaveValue("");
});
