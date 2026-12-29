import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CloseDialog } from "@/features/cash-sessions/components/CloseDialog";
import { DrawerOverview } from "@/features/cash-sessions/components/DrawerBreakdown";
import { DrawerEventDialog } from "@/features/cash-sessions/components/DrawerEventDialog";
import { PendingCardReturns } from "@/features/cash-sessions/components/PendingCardReturns";
import { ReceiptDialog } from "@/features/pos/components/ReceiptDialog";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CashSessionStats, Order } from "@/types";

vi.mock("@/hooks/useLedger", () => ({ useLedger: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ tenant: { isPractice: true } }) }));
vi.mock("@/app/StoreProvider", () => ({
  useCurrency: () => "ILS",
  useStore: () => ({ store: { id: "branch", name: "Current name", currency: "ILS", settings: {
    localization: { timezone: "UTC" }, receipt: { paperWidth: "58mm" }, payments: { cashEnabled: true },
  } } }),
}));

const sale: Order = {
  id: "sale", receiptNumber: "R-000007", storeId: "branch", cashierId: "cashier", createdAt: "2026-12-29T08:00:00Z",
  seller: { name: "Old shop", nameAr: "المحل القديم", currency: "ILS", timezone: "Asia/Hebron" },
  items: [{ id: "line", productId: "item", name: "Water", quantity: 1, unitPrice: 3, lineTotal: 3, modifiers: [] }],
  payments: [{ id: "p", method: "cash", amount: 3, tenderedAmount: 10, changeAmount: 7 }],
  total: 3, subtotal: 3, discount: 0, status: "completed",
};
const stats: CashSessionStats = {
  blindClose: false, review: "snapshot", expectedCash: 100, openingFloat: 100, orders: 0, refunds: 0, grossSales: 0, returns: 0,
  totalSales: 0, cashSales: 0, cardSales: 0, debtSales: 0, storeCreditSales: 0, collections: 0, expenses: 0,
  supplierPayments: 0, safeDrops: 0, payIns: 0, payOuts: 0, corrections: 0, movementCount: 1,
};
const button = (name: string) => screen.getByRole("button", { name });
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "en");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["ar", "en"])("keeps the printed identity and retires the change instruction after print · %s", locale => {
  localStorage.setItem("pos.locale", locale);
  vi.spyOn(window, "print").mockImplementation(() => { window.dispatchEvent(new Event("afterprint")); });
  render(<I18nProvider><ReceiptDialog order={sale} onClose={vi.fn()} /></I18nProvider>);
  const ar = locale === "ar";
  const change = ar ? "رجّع للزبون" : "Change to give";
  const print = button(ar ? "طباعة الإيصال" : "Print receipt");
  const paper = document.querySelector("[data-receipt]");
  expect(paper).toHaveAttribute("data-receipt", "58mm");
  expect(screen.getByText(change).querySelector("bdi")).toHaveAttribute("dir", "ltr");
  expect(screen.getByText(change)).toHaveTextContent("7.00");
  fireEvent.click(print);
  expect(screen.queryByText(change)).toBeNull();
  expect(paper).toHaveTextContent(ar ? "المحل القديم" : "Old shop");
  expect(paper).toHaveTextContent(ar ? "نسخة مكررة" : "Duplicate copy");
  expect(paper).toHaveTextContent(ar ? "تجربة فقط" : "Practice only");
  expect(paper).toHaveTextContent("7.00");
  expect(paper).not.toHaveTextContent("Current name");
  expect(screen.getByRole("combobox", { name: ar ? "سبب إعادة الطباعة" : "Reprint reason" })).toBeVisible();
  expect(print).toBeDisabled();
});

it("shows the quoted source and separates the debt reduction from the cash payout until the draft changes", async () => {
  const order: Order = { ...sale, payments: [{ id: "debt", method: "debt", amount: 3 }] };
  vi.spyOn(api.orders, "refundedByItem").mockResolvedValue({});
  vi.spyOn(api.orders, "quoteRefund").mockResolvedValue({
    quoteId: "quote", alternate: true, amountCents: 300, sources: { debt: 300 }, fullyReturned: true,
    lines: [{ orderItemId: "line", quantity: 1, disposition: "restock", amountCents: 300,
      creditedCents: 0, remainingCents: 0, remainingQuantity: 0 }],
    payments: [{ method: "debt", amountCents: 200 }, { method: "cash", amountCents: 100 }],
  });
  render(<QueryClientProvider client={new QueryClient()}><I18nProvider>
    <RefundDialog open order={order} cashierId="cashier" sessionId="shift" onClose={vi.fn()} onSubmit={vi.fn()} />
  </I18nProvider></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /All remaining/ }));
  await waitFor(() => expect(button("Confirm refund")).toBeEnabled());
  expect(screen.getByText("On account").closest("span")).toHaveTextContent("3.00");
  expect(screen.getByText("Debt reduction").parentElement).toHaveTextContent("2.00");
  expect(screen.getByText("Cash refund").parentElement).toHaveTextContent("1.00");
  fill("Refund reason", "Changed");
  expect(button("Confirm refund")).toBeDisabled();
  expect(screen.queryByText("Cash refund")).toBeNull();
});

it("hides the journal and variance in a blind count and requires an explicit zero", () => {
  // Simulate a stale amount left on an otherwise blind response.
  const blind = { ...stats, blindClose: true } as unknown as CashSessionStats;
  const submit = vi.fn();
  render(<I18nProvider>
    <DrawerOverview stats={blind} manual={vi.fn()} journal={vi.fn()} />
    <CloseDialog stats={blind} busy={false} onCancel={vi.fn()} onSubmit={submit} />
  </I18nProvider>);
  expect(button("Close session")).toBeDisabled();
  fill("Counted closing cash", "٠");
  expect(document.body).not.toHaveTextContent(/100\.00|Movement journal|Drawer short|Expected in drawer/);
  fireEvent.click(button("Close session"));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ review: "snapshot", closingAmount: 0 }));
});

it("keeps the counted value, shows a shortfall and requires the reason before closing", () => {
  const submit = vi.fn();
  render(<I18nProvider><CloseDialog stats={stats} busy={false} onCancel={vi.fn()} onSubmit={submit} /></I18nProvider>);
  fill("Counted closing cash", "٩٢");
  expect(screen.getByRole("status")).toHaveTextContent(/Drawer short.*8\.00/);
  expect(button("Close session")).toBeDisabled();
  fill("Variance reason", "Recounted");
  fireEvent.click(button("Close session"));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ closingAmount: 92, varianceReason: "Recounted" }));
});

it("previews the signed correction without submitting a negative amount", () => {
  const submit = vi.fn();
  render(<I18nProvider><DrawerEventDialog open submitting={false} onClose={vi.fn()} onSubmit={submit} /></I18nProvider>);
  fireEvent.click(button("Correction"));
  fill("Amount", "٢٫٥٠");
  expect(screen.getByRole("status")).toHaveTextContent(/Cash in.*\+.*2\.50/);
  fireEvent.click(button("Cash out"));
  expect(screen.getByRole("status")).toHaveTextContent(/Cash out.*-.*2\.50/);
  expect(button("Record movement")).toBeDisabled();
  fill("Reason", "Correction");
  fireEvent.click(button("Record movement"));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ type: "correction", direction: "out", amount: 2.5 }));
});

it("keeps each terminal under the return decision and clears its evidence after a correction", () => {
  render(<QueryClientProvider client={new QueryClient()}><I18nProvider>
    <PendingCardReturns unavailable={false} checking={false} retry={vi.fn()} claims={[{
      id: "claim", kind: "refund", orderId: sale.id, number: sale.receiptNumber, operator: "Clerk", currency: "ILS",
      cashSessionId: "drawer", registerId: null, reservedAt: sale.createdAt, cardCents: 300, cashCents: 0,
      payments: [{ method: "card", amountCents: 300 }],
      cardDestinations: [{ paymentId: "term-A", amountCents: 200 }, { paymentId: "term-B", amountCents: 100 }],
    }]} />
  </I18nProvider></QueryClientProvider>);
  fireEvent.click(button("Review return R-000007"));
  const review = within(screen.getByRole("group", { name: "What happened to the money?" }));
  const paid = review.getByRole("radio", { name: "Money was already returned" });
  fireEvent.click(paid);
  const cards = review.getAllByRole("group");
  expect(cards).toHaveLength(2);
  expect(cards[0]).toHaveTextContent("term-A");
  const first = within(cards[0]);
  fireEvent.change(first.getByLabelText("Amount returned to card"), { target: { value: "2" } });
  fireEvent.click(first.getByRole("checkbox"));
  expect(first.getByRole("checkbox")).toBeChecked();
  fireEvent.click(review.getByRole("radio", { name: "Money was not returned" }));
  expect(review.queryByLabelText("Amount returned to card")).toBeNull();
  fireEvent.click(paid);
  expect(first.getByLabelText("Amount returned to card")).toHaveValue("");
  expect(first.getByRole("checkbox")).not.toBeChecked();
  expect(button("Record refund in POS")).toBeDisabled();
});
