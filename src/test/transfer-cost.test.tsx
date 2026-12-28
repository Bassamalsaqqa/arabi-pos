import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TransferUnitCost } from "@/components/TransferUnitCost";
import { formatMoney, I18nProvider } from "@/i18n/I18nProvider";

vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it.each(["ar", "en"] as const)("distinguishes an unknown source cost from a verified zero in %s", locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const label = locale === "ar" ? "تكلفة الوحدة في الفرع المرسل" : "Source unit cost";
  const unknown = locale === "ar" ? "غير معروفة" : "Unknown";
  const view = (cost: number | null, rounded = false) => <I18nProvider><TransferUnitCost cost={cost} rounded={rounded} /></I18nProvider>;
  const { rerender, container } = render(view(null));
  expect(container).toHaveTextContent(label);
  expect(screen.getByText(unknown)).toBeVisible();
  expect(container).not.toHaveTextContent("0.00");
  for (const cost of [0, 1.25]) {
    rerender(view(cost));
    expect(container.textContent).toContain(formatMoney(cost, "ILS", locale));
    expect(screen.queryByText(unknown)).toBeNull();
  }
  rerender(view(0, true));
  expect(container.textContent).toContain("< " + formatMoney(0.01, "ILS", locale));
  expect(container).not.toHaveTextContent("0.00");
  rerender(view(0.33, true));
  expect(container.textContent).toContain("≈ " + formatMoney(0.33, "ILS", locale));
});
