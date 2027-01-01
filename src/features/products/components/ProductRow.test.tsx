import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { Product } from "@/types";
import { ProductRow } from "./ProductRow";

const money = vi.hoisted(() => vi.fn((value: number) => value.toFixed(2)));
vi.mock("@/hooks/useMoney", () => ({ useMoney: () => money }));
vi.mock("@/services/api", () => ({ api: {} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it.each(["ar", "en"])("keeps selection independent of product details and edits the latest product in %s", locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const product: Product = {
    id: "p", storeId: "s", categoryId: "c", name: "Tea", nameAr: "شاي", sku: "T1",
    active: true, price: 2, modifierGroupIds: [],
  };
  const onSelect = vi.fn();
  const openDialog = vi.fn();
  const row = (item: Product, selected: boolean) => <I18nProvider><ul>
    <ProductRow product={item} selected={selected} onSelect={onSelect} openDialog={openDialog} />
  </ul></I18nProvider>;
  const { rerender } = render(row(product, false));
  const name = locale === "ar" ? "شاي" : "Tea";
  const checkbox = screen.getByRole("checkbox", { name: name + " · T1" });
  checkbox.focus();
  money.mockClear();
  fireEvent.click(checkbox);
  expect(onSelect).toHaveBeenCalledWith("p", true);
  rerender(row(product, true));
  expect(checkbox).toBeChecked();
  expect(checkbox).toHaveFocus();
  expect(money).not.toHaveBeenCalled();

  const updated = { ...product, price: 3, sku: "T2" };
  rerender(row(updated, true));
  expect(checkbox).toHaveAccessibleName(name + " · T2");
  expect(screen.getByText("3.00")).toBeVisible();
  fireEvent.click(screen.getByText(name));
  expect(openDialog).toHaveBeenCalledWith({ action: "edit", product: updated });
  rerender(row({ ...updated, active: false }, false));
  expect(screen.queryByRole("checkbox")).toBeNull();
});
