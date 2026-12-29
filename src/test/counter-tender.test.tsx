import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CartPanel } from "@/features/pos/components/CartPanel";
import { useCashReturn } from "@/features/pos/hooks/useCashReturn";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { addProductLine } from "@/features/pos/utils/cart";
import { I18nProvider } from "@/i18n/I18nProvider";
import { saveDraft, ticketScope } from "@/services/ticketStorage";
import type { Product } from "@/types";

vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({}) }));

const product: Product = { id: "tea", storeId: "demo", categoryId: "drinks", name: "Tea",
  price: 7, active: true, modifierGroupIds: [] };
const scope = ticketScope("demo", "cashier");
const complete = vi.fn();

function Ticket({ compact }: { compact: boolean }) {
  const cart = usePosCart(scope, "drawer", { cashEnabled: true, cardEnabled: true, debtEnabled: false, storeCreditEnabled: false });
  const cashReturn = useCashReturn(scope, cart, false, false);
  return <CartPanel compactPayment={compact} cart={cart} cashReturn={cashReturn} storeReady busy={false}
    acceptTender reviewRequired={false} productsById={new Map([[product.id, product]])}
    onHold={vi.fn()} onResume={vi.fn()} onClear={vi.fn()} onComplete={complete} />;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("keeps one tender and the entered amount while moving Other methods to the short-screen toolbar", () => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "en");
  saveDraft(scope, { commandId: "draft", paymentMethod: "cash", payments: [], cashText: "", cashReceived: 0,
    changeDue: 0, lines: addProductLine([], product, []) });
  const client = new QueryClient();
  const ticket = (compact: boolean) => <QueryClientProvider client={client}>
    <I18nProvider><Ticket compact={compact} /></I18nProvider>
  </QueryClientProvider>;
  const { rerender } = render(ticket(false));
  const cash = screen.getByLabelText("Received");
  fireEvent.change(cash, { target: { value: "١٠" } });
  rerender(ticket(true));
  const methods = screen.getByRole("button", { name: "Other methods" });
  expect(methods.closest(".compact-actions")).toBeTruthy();
  expect(methods).toBeDisabled();
  expect(screen.getByLabelText("Received")).toBe(cash);
  expect(screen.getByTestId("change-due")).toHaveTextContent("3.00");
  rerender(ticket(false));
  expect(screen.getByText("Other methods").closest(".till-methods")).toBeTruthy();
  expect(screen.getByText("Other methods")).toBeDisabled();
  expect(cash).toHaveValue("10");
  expect(complete).not.toHaveBeenCalled();
});
