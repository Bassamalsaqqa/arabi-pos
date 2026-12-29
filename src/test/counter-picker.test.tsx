import * as React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { CategoryRail } from "@/features/pos/components/CategoryRail";
import type { Product } from "@/types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each(["ar", "en"])("filters eligible categories and restores focus in %s", async locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const categories = ["Drinks", "Hidden", "Empty"].map((name, index) => ({
    id: name, storeId: "demo", name, nameAr: index ? name : "أَشْربة", active: index !== 1, sortOrder: index,
  }));
  const products: Product[] = ["Drinks", "Hidden"].map(categoryId => ({
    id: categoryId, categoryId, name: categoryId, storeId: "demo", price: 4, active: true, modifierGroupIds: [],
  }));
  const select = vi.fn();
  render(<I18nProvider><CategoryRail categories={categories} products={products} activeCategoryId="Drinks" onSelect={select} /></I18nProvider>);
  const trigger = screen.getByRole("button", { name: screen.getByRole("group").getAttribute("aria-label")! });
  fireEvent.click(trigger);
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByText(/Hidden|Empty/)).toBeNull();
  const input = dialog.getByRole("textbox");
  fireEvent.change(input, { target: { value: "zzz" } });
  expect(dialog.getByRole("status")).toHaveTextContent("0");
  fireEvent.change(input, { target: { value: locale === "ar" ? "اشرب" : "DRINK" } });
  expect(dialog.getByRole("status")).toHaveTextContent("1");
  fireEvent.click(dialog.getByRole("button", { pressed: true }));
  expect(select).toHaveBeenCalledWith("Drinks");
  expect(screen.queryByRole("dialog")).toBeNull();
  await vi.waitFor(() => expect(trigger).toHaveFocus());
  fireEvent.click(trigger);
  expect(screen.getByRole("textbox")).toHaveValue("");
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
  expect(select).toHaveBeenCalledTimes(1);
});
