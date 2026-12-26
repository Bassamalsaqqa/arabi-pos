import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { RecoveryDialog } from "@/features/pos/components/RecoveryDialog";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { orderBody } from "@/services/approvalOperation";
import { ApiError } from "@/services/http";
import { acceptedKey, pendingCheckout, pendingKey, saveDraft, startCheckout, ticketScope, type TicketDraft } from "@/services/ticketStorage";

const calls = vi.hoisted(() => ({
  recoverCheckout: vi.fn(), checkout: vi.fn(), resumeSaleReview: vi.fn(), settleReviewed: vi.fn(),
  completed: vi.fn(), refresh: vi.fn(), reconciled: vi.fn(),
}));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { orders: calls, staffAccess: calls } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: { id: "cashier", role: "cashier" }, restricted: false }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ refresh: calls.refresh }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online", retry: async () => undefined }) }));
vi.mock("@/hooks/useMoney", () => ({ useMoney: () => (value: number) => value.toFixed(2) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ locale: "en", t: (key: string) => key }) }));

const scope = ticketScope("shop", "cashier");
const draft: TicketDraft = {
  commandId: "original", cashSessionId: "drawer", cashText: "10", cashReceived: 10, changeDue: 2,
  paymentMethod: "cash", payments: [], orderDiscount: { type: "percentage", value: 20, reasonCode: "promotion" },
  lines: [{ key: "line", quantity: 1, modifiers: [], product: {
    id: "p", storeId: "shop", categoryId: "c", name: "Coffee", active: true, modifierGroupIds: [], price: 10, unit: "piece",
  } }],
};
const review = { reviewId: "temporary-decision", reference: "91475639" };
const receipt = { id: "order", storeId: "shop", cashSessionId: "drawer", cashierId: "cashier", receiptNumber: "R-000001", items: [{ productId: "p" }] };
const rejected = (key: string) => new ApiError(422, "validation", "Rejected", { [key]: ["Denied"] });
const journal = () => [acceptedKey(scope), pendingKey(scope)].map(key => localStorage.getItem(key));

function Recovery({ approvalRequired }: { approvalRequired: boolean }) {
  const checkout = usePosCheckout(scope, "cashier", "drawer", calls.completed, calls.reconciled, approvalRequired);
  return <RecoveryDialog checkout={checkout} />;
}

function openTill(approvalRequired = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><Recovery approvalRequired={approvalRequired} /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.resetAllMocks();
  calls.recoverCheckout.mockResolvedValue({ data: null });
  calls.resumeSaleReview.mockResolvedValue({ state: "approved", review });
  calls.refresh.mockResolvedValue(undefined);
  saveDraft(scope, draft);
  startCheckout(scope, { ...buildPosOrderInput(draft, "cashier", "drawer", draft.commandId), expectedRegisterId: null });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("requires explicit posting of the exact live decision and keeps it out of storage across remounts", async () => {
  const saved = journal();
  const command = pendingCheckout(scope)!;
  const operation = { path: "orders", idempotencyKey: command.idempotencyKey, body: orderBody(command) };
  const first = openTill();
  await screen.findByTestId("record-reviewed-payment");
  expect(calls.resumeSaleReview).toHaveBeenCalledWith(operation);
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  expect(screen.queryByText("pos.pendingRetry")).toBeNull();
  expect(journal()).toEqual(saved);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/temporary-decision|91475639|approvalToken/);
  first.unmount();
  calls.settleReviewed.mockResolvedValue(receipt);
  openTill();
  fireEvent.click(await screen.findByTestId("record-reviewed-payment"));
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(receipt, true));
  expect(calls.settleReviewed).toHaveBeenCalledTimes(1);
  expect(calls.settleReviewed).toHaveBeenCalledWith(operation, review);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
});

it("keeps evidence and offers drawer review when approval expires between lookup and posting", async () => {
  const saved = journal();
  calls.settleReviewed.mockRejectedValue(rejected("review"));
  calls.resumeSaleReview.mockResolvedValueOnce({ state: "approved", review }).mockResolvedValue({ state: "unavailable" });
  const first = openTill();
  fireEvent.click(await screen.findByTestId("record-reviewed-payment"));
  await screen.findByText("access.reviewUnavailable");
  expect(screen.getByText("access.drawer")).toBeEnabled();
  expect(screen.queryByTestId("request-owner-review")).toBeNull();
  expect(screen.queryByTestId("record-reviewed-payment")).toBeNull();
  first.unmount();
  openTill();
  await screen.findByText("access.reviewUnavailable");
  expect(journal()).toEqual(saved);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(calls.completed).not.toHaveBeenCalled();
});

it("keeps an accepted tender and its pending key when an ordinary retry lacks a discount grant", async () => {
  const saved = journal();
  calls.resumeSaleReview.mockResolvedValue({ state: "none" });
  calls.checkout.mockRejectedValue(rejected("approval"));
  openTill();
  fireEvent.click(await screen.findByText("pos.pendingRetry"));
  await screen.findByText("access.reviewUnavailable");
  expect(journal()).toEqual(saved);
  expect(calls.checkout).toHaveBeenCalledTimes(1);
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  expect(calls.completed).not.toHaveBeenCalled();
});

it("waits for confirmation and takes the ordinary receipt first if it wins while checking", async () => {
  calls.resumeSaleReview.mockResolvedValue({ state: "waiting", review });
  openTill();
  await screen.findByText("access.waitOwner");
  expect(screen.getByText(review.reference)).toBeVisible();
  expect(screen.queryByTestId("record-reviewed-payment")).toBeNull();
  calls.recoverCheckout.mockResolvedValue({ data: receipt, stock: [{ productId: "p", stockVersion: 2, stockQty: 3, trackStock: true }] });
  await act(async () => { fireEvent.click(screen.getByText("pos.checkResult")); });
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(receipt, true));
  expect(calls.resumeSaleReview).toHaveBeenCalledTimes(1);
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
});

it("leaves an ordinary allowed discount on the same-key retry path without probing for owner approval", async () => {
  const original = pendingCheckout(scope)!;
  calls.checkout.mockResolvedValue({ data: receipt, stock: [{ productId: "p", stockVersion: 2, stockQty: 3, trackStock: true }] });
  openTill(false);
  fireEvent.click(await screen.findByText("pos.pendingRetry"));
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(receipt, true));
  expect(calls.checkout).toHaveBeenCalledWith({ ...original, approvalToken: undefined });
  expect(calls.resumeSaleReview).not.toHaveBeenCalled();
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
});

it("checks the original receipt after a lost settlement response and never reposts automatically", async () => {
  calls.recoverCheckout.mockResolvedValueOnce({ data: null }).mockResolvedValue({
    data: receipt, stock: [{ productId: "p", stockVersion: 2, stockQty: 3, trackStock: true }],
  });
  calls.settleReviewed.mockRejectedValue(new ApiError(0, "uncertain", "Reply lost"));
  openTill();
  fireEvent.click(await screen.findByTestId("record-reviewed-payment"));
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(receipt, true));
  expect(calls.recoverCheckout).toHaveBeenCalledTimes(2);
  expect(calls.settleReviewed).toHaveBeenCalledTimes(1);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
});
