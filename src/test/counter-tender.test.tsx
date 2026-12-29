import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

function Ticket({ toolbar }: { toolbar: HTMLElement | null }) {
  const cart = usePosCart(scope, "drawer", { cashEnabled: true, cardEnabled: true, debtEnabled: false, storeCreditEnabled: false });
  const cashReturn = useCashReturn(scope, cart, false, false);
  return <CartPanel compactMethods={toolbar} cart={cart} cashReturn={cashReturn} storeReady busy={false}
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
  const toolbar = document.createElement("div");
  const ticket = (target: HTMLElement | null) => <QueryClientProvider client={client}>
    <I18nProvider><Ticket toolbar={target} /></I18nProvider>
  </QueryClientProvider>;
  const { rerender } = render(ticket(null));
  const cash = screen.getByLabelText("Received");
  fireEvent.change(cash, { target: { value: "١٠" } });
  rerender(ticket(toolbar));
  expect(screen.queryByText("Other methods")).toBeNull();
  expect(within(toolbar).getByText("Other methods")).toBeDisabled();
  expect(screen.getByLabelText("Received")).toBe(cash);
  expect(screen.getByTestId("change-due")).toHaveTextContent("3.00");
  rerender(ticket(null));
  expect(toolbar).toBeEmptyDOMElement();
  expect(screen.getByText("Other methods")).toBeDisabled();
  expect(cash).toHaveValue("10");
  expect(complete).not.toHaveBeenCalled();
});
