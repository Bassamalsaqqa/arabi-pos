import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DeviceReview } from "@/features/cash-sessions/components/DeviceReview";
import { RecoveryDialog } from "@/features/pos/components/RecoveryDialog";
import { authTokens } from "@/services/authTokens";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { deviceTickets } from "@/services/deviceTickets";
import { ApiError } from "@/services/http";
import { acceptedKey, cashReturnKey, clearReviewedCash, deviceId, unresolvedCount, completionKey, holdKey, pendingCheckout, pendingKey, reviewKey, saveDraft, startCheckout, ticketScope, type TicketDraft } from "@/services/ticketStorage";

const calls = vi.hoisted(() => ({
  checkoutResult: vi.fn(), recoverCheckout: vi.fn(), listPinUsers: vi.fn(), settle: vi.fn(), requestPaymentReview: vi.fn(),
  settleReviewed: vi.fn(), inspectTicket: vi.fn(), resolveTicket: vi.fn(), recheck: vi.fn(), completed: vi.fn(),
}));
const network = vi.hoisted(() => ({ status: "online", retry: vi.fn() }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { orders: calls, staffAccess: calls, cashSessions: calls } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ requireSessionCheck: calls.recheck, restricted: true, user: { id: "cashier", role: "cashier" }, selectedStore: { id: "shop" } }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({}) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => network }));
vi.mock("@/hooks/useMoney", () => ({ useMoney: () => (value: number) => value.toFixed(2) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ locale: "en", t: (key: string) => key }) }));

const scope = ticketScope("shop", "cashier");
const draft: TicketDraft = {
  commandId: "sale", cashSessionId: "drawer", cashText: "10", cashReceived: 10, changeDue: 0,
  paymentMethod: "cash", payments: [], lines: [{ key: "line", quantity: 1, modifiers: [], product: {
    id: "p", storeId: "shop", categoryId: "c", name: "Coffee", active: true, modifierGroupIds: [], price: 10, unit: "piece",
  } }],
};
const journal = () => [acceptedKey(scope), pendingKey(scope)].map(key => localStorage.getItem(key));
const deviceKey = "pos.v2.device";
const review = { reviewId: "decision", reference: "91475639" };

function Recovery() {
  const checkout = usePosCheckout(scope, "cashier", "drawer", calls.completed, calls.completed, true);
  return <RecoveryDialog checkout={checkout} />;
}

function open(content = <Recovery />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemoryRouter>{content}</MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  authTokens.set("merchant", "cashier-login");
  vi.stubGlobal("React", React);
  vi.resetAllMocks();
  network.status = "online";
  calls.recoverCheckout.mockResolvedValue({ data: null });
  calls.listPinUsers.mockResolvedValue([]);
  calls.requestPaymentReview.mockResolvedValue(review);
  saveDraft(scope, draft);
  startCheckout(scope, { ...buildPosOrderInput(draft, "cashier", "drawer", draft.commandId), expectedRegisterId: null });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function managerApproval() {
  calls.listPinUsers.mockResolvedValue([{ id: "manager", role: "manager", username: "layla", name: "Layla" }]);
  open();
  fireEvent.click(await screen.findByText("access.settle"));
  fireEvent.change(await screen.findByLabelText("access.reason"), { target: { value: "Matched cash" } });
  fireEvent.change(screen.getByLabelText("staff.pin"), { target: { value: "٤٢٣١" } });
  fireEvent.click(screen.getByRole("checkbox"));
  const approve = screen.getByTestId("approve-verified");
  expect(approve).toBeEnabled();
  return approve;
}

it("withdraws an open restricted approval when another tab changes the device identity", async () => {
  const saved = journal();
  const approve = await managerApproval();
  localStorage.setItem(deviceKey, "changed");
  fireEvent(window, new StorageEvent("storage", { key: deviceKey }));
  expect(screen.queryByTestId("approve-verified")).toBeNull();
  fireEvent.click(approve);
  expect(screen.getByText("pos.unreadableNote")).toBeVisible();
  expect(calls.settle).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("does not open approval from a stale restricted settlement button", async () => {
  open();
  const settle = await screen.findByText("access.settle");
  localStorage.setItem(deviceKey, "changed");
  fireEvent.click(settle);
  expect(screen.getByText("pos.unreadableNote")).toBeVisible();
  expect(calls.listPinUsers).not.toHaveBeenCalled();
});

it("rechecks the saved identity after reconnecting and before sending the PIN", async () => {
  const saved = journal();
  const approve = await managerApproval();
  network.status = "offline";
  network.retry.mockImplementationOnce(async () => localStorage.removeItem(deviceKey));
  fireEvent.click(approve);
  await waitFor(() => expect(network.retry).toHaveBeenCalledOnce());
  expect(calls.settle).not.toHaveBeenCalled();
  expect(await screen.findByText("pos.unreadableNote")).toBeVisible();
  expect(localStorage.getItem(deviceKey)).toBeNull();
  expect(journal()).toEqual(saved);
});

it.each(["request", "record"])("checks the exact sale before the owner review %s without a storage event", async step => {
  open();
  fireEvent.click(await screen.findByText("access.settle"));
  const request = await screen.findByTestId("request-owner-review");
  if (step === "record") fireEvent.click(request);
  const action = step === "record" ? await screen.findByTestId("record-reviewed-payment") : request;
  const changed = { ...pendingCheckout(scope), note: "changed under the same key" };
  localStorage.setItem(pendingKey(scope), JSON.stringify(changed));
  const saved = journal();
  fireEvent.click(action);
  expect(calls.requestPaymentReview).toHaveBeenCalledTimes(step === "record" ? 1 : 0);
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  await waitFor(() => expect(calls.recoverCheckout).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId("payment-reference")).toBeNull();
  expect(journal()).toEqual(saved);
});

it.each(["manager", "owner"])("allows the unchanged restricted sale to be verified by the %s with its original key", async approver => {
  const command = pendingCheckout(scope)!;
  const receipt = { id: "order", receiptNumber: "R-01", storeId: "shop", cashierId: "cashier", cashSessionId: "drawer", items: command.items, payments: command.payments };
  const operation = expect.objectContaining({ path: "orders", idempotencyKey: command.idempotencyKey });
  if (approver === "manager") {
    calls.settle.mockResolvedValue(receipt);
    const approve = await managerApproval();
    fireEvent(window, new StorageEvent("storage", { key: "unrelated" }));
    fireEvent.click(approve);
    expect(calls.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      operation, approverUserId: "manager", pin: "4231", verified: true,
    }));
  } else {
    calls.settleReviewed.mockResolvedValue(receipt);
    open();
    fireEvent.click(await screen.findByText("access.settle"));
    fireEvent.click(await screen.findByTestId("request-owner-review"));
    fireEvent.click(await screen.findByTestId("record-reviewed-payment"));
    expect(calls.settleReviewed).toHaveBeenCalledExactlyOnceWith(operation, review);
  }
  await waitFor(() => expect(calls.completed).toHaveBeenCalledExactlyOnceWith(receipt, true));
  expect(journal()).toEqual([null, null]);
});

it("keeps a restricted account sale pending without asking anyone to attest to received money", async () => {
  localStorage.clear();
  const account: TicketDraft = { ...draft, cashText: "", cashReceived: 0, customerId: "buyer",
    payments: [{ method: "debt", customerId: "buyer", amount: 10 }] };
  saveDraft(scope, account);
  startCheckout(scope, { ...buildPosOrderInput(account, "cashier", "drawer", account.commandId), expectedRegisterId: null });
  const saved = journal();
  open();
  await screen.findByText("access.paused");
  for (const label of ["access.settle", "approval.request", "pos.pendingRetry"]) expect(screen.queryByText(label)).toBeNull();
  expect(journal()).toEqual(saved);
});

it.each([
  { edit: { unconfirmedCashText: "9999" }, note: "drawer.cashUncertain", check: "drawer.reviewCash" },
  { edit: { priorCashText: "12" }, note: "drawer.cashUncertain", check: "drawer.reviewCash" },
  { edit: { cashText: "12.343" }, note: "drawer.cashUncertain", check: "drawer.reviewCash" },
  { edit: { terminal: { terminalConfirmed: true, terminalReference: "legacy" } }, note: "drawer.cardUncertain", check: "drawer.reviewCard" },
])("keeps uncertain evidence separate from an account entry in manager review · $edit", async ({ edit, note, check }) => {
  localStorage.clear();
  const payments = [{ method: "debt" as const, customerId: "buyer", amount: 4 }];
  saveDraft(scope, { ...draft, payments, cashReceived: 0, cashText: "", ...edit });
  const saved = journal();
  calls.inspectTicket.mockResolvedValue({ status: "unposted", cashier: "Cashier" });
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={vi.fn()} />);
  expect(await screen.findByText(note)).toBeVisible();
  expect(screen.getByText("4.00")).toBeVisible();
  expect(screen.getByRole("checkbox")).toHaveAccessibleName(check);
  expect(screen.queryByText("drawer.reviewAccount")).toBeNull();
  expect(screen.getByText("drawer.reviewLocal").parentElement).not.toHaveTextContent(/9999|12[.]/);
  if ("priorCashText" in edit) {
    const reference = screen.getByRole("group", { name: "Unconfirmed cash" });
    expect(reference).toHaveTextContent("For reference only 12.00");
    expect(screen.getAllByText("12.00")).toHaveLength(1);
  } else expect(screen.queryByText(/9999|12[.]/)).toBeNull();
  expect(deviceTickets("shop")[0].tenders()).toEqual(payments);
  expect(journal()).toEqual(saved);
});

it("preserves a replaced claim when automatic cashier recovery receives confirmed reconciliation", async () => {
  localStorage.removeItem(pendingKey(scope));
  const marker = cashReturnKey(scope, draft.commandId);
  localStorage.setItem(marker, JSON.stringify([deviceId(), draft.cashText, "original"]));
  const [ticket] = deviceTickets("shop");
  ticket.beginReview();
  const lock = localStorage.getItem(reviewKey(scope));
  const saved = journal();
  const next = JSON.stringify([deviceId(), draft.cashText, "new"]);
  calls.checkoutResult.mockImplementationOnce(async () => {
    localStorage.setItem(marker, next);
    expect(() => ticket.finish("resolved")).toThrow();
    throw new ApiError(422, "reconciled", "Reconciled", { reconciled: ["yes"] });
  });
  open();
  await waitFor(() => expect(calls.checkoutResult).toHaveBeenCalledWith(ticket.identity.key, "drawer"));
  expect(calls.completed).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
  expect(localStorage.getItem(marker)).toBe(next);
  expect(localStorage.getItem(reviewKey(scope))).toBe(lock);
  expect(unresolvedCount("shop")).toBe(1);
});

it("explains an ambiguous legacy review without exposing or releasing the payment", async () => {
  const key = pendingCheckout(scope)!.idempotencyKey;
  localStorage.removeItem(pendingKey(scope));
  localStorage.setItem(reviewKey(scope), key);
  localStorage.setItem(cashReturnKey(scope, draft.commandId), JSON.stringify([deviceId(), draft.cashText]));
  const before = { ...localStorage };
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={vi.fn()} />);
  expect(await screen.findByText("drawer.reviewClaimChanged")).toBeVisible();
  expect(screen.queryByText("drawer.reviewSave")).toBeNull();
  expect(calls.inspectTicket).not.toHaveBeenCalled();
  expect(unresolvedCount("shop")).toBe(1);
  expect({ ...localStorage }).toEqual(before);
});

it("finishes the final confirmed review lock without asking the supervisor to reconcile twice", async () => {
  const { idempotencyKey } = pendingCheckout(scope)!;
  localStorage.setItem(reviewKey(scope), idempotencyKey);
  localStorage.setItem(completionKey(scope), idempotencyKey);
  localStorage.removeItem(pendingKey(scope));
  localStorage.removeItem(acceptedKey(scope));
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={vi.fn()} />);
  await screen.findByText("drawer.reviewSaved");
  expect(localStorage.getItem(reviewKey(scope))).toBeNull();
  expect(calls.inspectTicket).not.toHaveBeenCalled();
  expect(calls.resolveTicket).not.toHaveBeenCalled();
});

it.each(["pending", "accepted only"])("withholds tenders if the device identity changes during drawer inspection (%s)", async kind => {
  if (kind === "accepted only") localStorage.removeItem(pendingKey(scope));
  const saved = journal();
  calls.inspectTicket.mockImplementationOnce(async () => {
    localStorage.setItem(deviceKey, "changed");
    return { status: "unposted", cashier: "Cashier" };
  });
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={vi.fn()} />);
  expect(await screen.findByText("common.loadError")).toBeVisible();
  expect(screen.queryByText("drawer.reviewLocal")).toBeNull();
  expect(screen.queryByText("drawer.reviewSave")).toBeNull();
  expect(journal()).toEqual(saved);
});

it("withdraws an open accepted-only review when another tab changes the device", async () => {
  localStorage.removeItem(pendingKey(scope));
  const saved = journal();
  calls.inspectTicket.mockResolvedValue({ status: "unposted", cashier: "Cashier" });
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={vi.fn()} />);
  await screen.findByText("drawer.reviewLocal");
  localStorage.setItem(deviceKey, "changed");
  fireEvent(window, new StorageEvent("storage", { key: deviceKey }));
  await screen.findByText("drawer.reviewRetry");
  expect(screen.queryByText("drawer.reviewLocal")).toBeNull();
  expect(screen.queryByText("drawer.reviewSave")).toBeNull();
  expect(calls.resolveTicket).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it.each(["reconnecting", "resolving"])("preserves an accepted-only payment when device identity changes while %s", async step => {
  const original = pendingCheckout(scope)!.idempotencyKey;
  localStorage.removeItem(pendingKey(scope));
  const saved = journal();
  calls.inspectTicket.mockResolvedValue({ status: "unposted", cashier: "Cashier" });
  calls.resolveTicket.mockImplementation(async () => {
    localStorage.setItem(deviceKey, "changed");
    return { resolutionId: "decision" };
  });
  const done = vi.fn();
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={done} />);
  await screen.findByText("drawer.reviewLocal");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Matched the payment" } });
  fireEvent.click(screen.getByRole("checkbox"));
  if (step === "reconnecting") {
    network.status = "offline";
    network.retry.mockImplementationOnce(async () => localStorage.removeItem(deviceKey));
  }
  fireEvent.click(screen.getByText("drawer.reviewSave"));
  await screen.findByText("drawer.reviewRetry");
  expect(calls.resolveTicket).toHaveBeenCalledTimes(step === "resolving" ? 1 : 0);
  const lock = localStorage.getItem(reviewKey(scope));
  if (step === "resolving") expect(JSON.parse(lock!)).toEqual({ key: original, commandId: draft.commandId, claim: null });
  else expect(lock).toBeNull();
  expect(localStorage.getItem(completionKey(scope))).toBeNull();
  expect(journal()).toEqual(saved);
  expect(done).not.toHaveBeenCalled();
  expect(screen.queryByText("drawer.reviewLocal")).toBeNull();
  expect(screen.queryByText("drawer.reviewSave")).toBeNull();
});

it("keeps another register's terminal reference out of counter review and allows retry after repair", async () => {
  const original = localStorage.getItem(pendingKey(scope))!;
  localStorage.setItem(pendingKey(scope), JSON.stringify({ ...pendingCheckout(scope), expectedRegisterId: "other",
    payments: [{ method: "card", amount: 10, terminalReference: "private-terminal" }] }));
  const saved = journal();
  calls.inspectTicket.mockResolvedValue({ status: "unposted", cashier: "Cashier" });
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={vi.fn()} />);
  await waitFor(() => expect(screen.queryByText("common.loading")).toBeNull());
  expect(calls.inspectTicket).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).not.toHaveTextContent("private-terminal");
  expect(screen.queryByText("drawer.reviewSave")).toBeNull();
  expect(calls.resolveTicket).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
  localStorage.setItem(pendingKey(scope), original);
  fireEvent.click(screen.getByText("common.retry"));
  expect(await screen.findByText("drawer.reviewLocal")).toBeVisible();
  expect(calls.inspectTicket).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ registerId: null, cashierId: "cashier" }));
});

function interruptCash(edit: Partial<TicketDraft> = {}, beforeOpen?: () => void) {
  localStorage.clear();
  saveDraft(scope, { ...draft, cashText: "10.00" });
  saveDraft(scope, { ...draft, commandId: "edit", previousCommandId: draft.commandId,
    priorCashText: "10.00", cashText: "", cashReceived: 0, ...edit }, draft.commandId);
  calls.inspectTicket.mockResolvedValue({ status: "unposted", cashier: "Cashier", review: "inspection" });
  calls.resolveTicket.mockResolvedValue({ resolutionId: "decision" });
  beforeOpen?.();
  open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={calls.completed} />);
}

async function checkSale() {
  fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Checked ticket" } });
  fireEvent.click(screen.getByRole("checkbox"));
  return screen.getByText("drawer.reviewSave");
}

it.each(["", "0.00", "10.007"])("keeps the previous cash separate after editing it to %j", async cashText => {
  interruptCash({ cashText });
  const original = journal();
  const save = await checkSale();
  expect(screen.getByRole("group", { name: "Unconfirmed cash" })).toHaveTextContent("10.00");
  expect(screen.queryByText("drawer.reviewLocal")).toBeNull();
  expect(screen.queryByText("drawer.reviewRefund")).toBeNull();
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(calls.resolveTicket).not.toHaveBeenCalled();
  expect(journal()).toEqual(original);

  fireEvent.click(screen.getByRole("radio", { name: /No cash was taken/ }));
  fireEvent.click(save);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
  expect(calls.resolveTicket).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    reason: "Unconfirmed cash 10.00 — No cash was taken for this entry\nChecked ticket", observed: [],
  }));
  expect(unresolvedCount("shop")).toBe(0);
});

it("keeps both possible amounts outside the recorded split and retries the checked decision", async () => {
  interruptCash({ priorCashText: "1", unconfirmedCashText: "1000", cashChoice: true,
    payments: [{ method: "card", amount: 3, terminalReference: "confirmed", terminalConfirmed: true }] });
  const saved = journal();
  calls.resolveTicket.mockRejectedValueOnce(new Error("Lost response"));
  const save = await checkSale();
  expect(screen.getByRole("group")).toHaveTextContent("1.00 or 1000.00");
  expect(screen.getByText("confirmed")).toBeVisible();
  fireEvent.click(screen.getByRole("radio", { name: /fully accounted/ }));
  fireEvent.click(save);
  await screen.findByText("drawer.reviewRetry");
  expect(journal()).toEqual(saved);
  expect(calls.resolveTicket).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    observed: [{ method: "card", amount: 3 }], reason: expect.stringContaining("Cash was received"),
  }));
  fireEvent.click(screen.getByText("drawer.reviewSave"));
  await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
  expect(calls.resolveTicket.mock.calls[1]).toEqual(calls.resolveTicket.mock.calls[0]);
  expect(unresolvedCount("shop")).toBe(0);
});

it("does not disclose scanner digits or reuse an answer after the same command changes", async () => {
  interruptCash({ unconfirmedCashText: "003377", priorCashText: undefined });
  const save = await checkSale();
  expect(screen.getByRole("dialog")).not.toHaveTextContent("003377");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("3377.00");
  fireEvent.click(screen.getByRole("radio", { name: /fully accounted/ }));
  const changed = JSON.stringify({ ...JSON.parse(journal()[0]!), priorCashText: "30.00" });
  localStorage.setItem(acceptedKey(scope), changed);
  fireEvent.click(save);
  await screen.findByText("drawer.reviewRetry");
  expect(screen.queryByRole("radio")).toBeNull();
  expect(calls.resolveTicket).not.toHaveBeenCalled();
  expect(journal()[0]).toBe(changed);
});

it("requires fresh verification if a receipt posts during the uncertain cash review", async () => {
  calls.inspectTicket.mockResolvedValueOnce({ status: "unposted", cashier: "Cashier" })
    .mockResolvedValueOnce({ status: "posted", cashier: "Cashier", number: "R-1", total: 3 });
  calls.resolveTicket.mockRejectedValueOnce(new ApiError(422, "changed", "Changed", { status: ["Check receipt"] }));
  interruptCash();
  const save = await checkSale();
  fireEvent.click(screen.getByRole("radio", { name: /fully accounted/ }));
  fireEvent.click(save);
  await screen.findByText("drawer.reviewMatch");
  expect(screen.getByText("R-1")).toBeVisible();
  // A cashier looking up the old key cannot finish the rejected decision.
  expect(() => clearReviewedCash(scope, calls.resolveTicket.mock.calls[0][0].key)).toThrow();
  expect(unresolvedCount("shop")).toBe(1);
  expect(screen.getByRole("radio", { name: /fully accounted/ })).not.toBeChecked();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: /fully accounted/ }));
  expect(screen.getByText("drawer.reviewSave")).toBeDisabled();
  fireEvent.click(await checkSale());
  await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
  expect(calls.resolveTicket).toHaveBeenCalledWith(expect.objectContaining({ status: "posted", observed: [] }));
});

it("binds interrupted cleanup to the checked cash values even if the sale key is reused", async () => {
  interruptCash();
  const save = await checkSale();
  calls.resolveTicket.mockImplementationOnce(async () => {
    localStorage.setItem(acceptedKey(scope), JSON.stringify({ ...JSON.parse(journal()[0]!), priorCashText: "90.00" }));
    return { resolutionId: "saved" };
  });
  fireEvent.click(screen.getByRole("radio", { name: /No cash was taken/ }));
  fireEvent.click(save);
  await screen.findByText("drawer.reviewRetry");
  const { key } = calls.resolveTicket.mock.calls[0][0];
  expect(() => clearReviewedCash(scope, key)).toThrow();
  expect(() => deviceTickets("shop")).toThrow();
  expect(journal()[0]).toContain("90.00");
  expect(calls.completed).not.toHaveBeenCalled();
});

it("requires a supervisor cash check for an older recorded review before local cleanup", async () => {
  calls.inspectTicket.mockResolvedValueOnce({ status: "unposted", cashier: "Cashier", resolutionId: "saved" });
  interruptCash({}, () => {
    const key = deviceTickets("shop")[0].identity.key;
    const lock = JSON.stringify({ key, commandId: "edit", claim: null });
    localStorage.setItem(reviewKey(scope), lock);
    expect(() => clearReviewedCash(scope, key, lock)).toThrow();
  });
  expect(() => deviceTickets("shop")[0].finish("saved")).toThrow();
  expect(unresolvedCount("shop")).toBe(1);
  const save = await screen.findByText("drawer.reviewSave");
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: /No cash was taken/ }));
  fireEvent.click(save);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
  expect(calls.resolveTicket).not.toHaveBeenCalled();
  expect(unresolvedCount("shop")).toBe(0);
});

it("withholds uncertain cash and release controls when the original cashier is active", async () => {
  calls.inspectTicket.mockResolvedValueOnce({ status: "active" });
  interruptCash();
  await screen.findByText("drawer.reviewActive");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("10.00");
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByText("drawer.reviewSave")).toBeNull();
  expect(unresolvedCount("shop")).toBe(1);
});

it("keeps a corrected positive entry on the ordinary tender review", async () => {
  interruptCash({ cashText: "2.50", cashReceived: 2.5, priorCashText: undefined });
  const save = await checkSale();
  expect(screen.getByRole("checkbox")).toHaveAccessibleName("drawer.reviewCash");
  expect(screen.queryByText("drawer.reviewRefund")).toBeNull();
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.click(save);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
  expect(calls.resolveTicket).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    observed: [{ method: "cash", amount: 2.5 }], reason: "Checked ticket",
  }));
});

it("requires the hold check alone and forgets the cash answer when moving between tickets", async () => {
  const other = ticketScope("shop", "other");
  interruptCash({}, () => {
    localStorage.setItem(holdKey(other), JSON.stringify({
      idempotencyKey: "held", paymentMethod: "cash", items: [{ productId: "p", quantity: 1 }],
    }));
    calls.inspectTicket.mockImplementation(async ({ kind }) => ({
      status: kind === "hold" ? "held" : "unposted", cashier: "Cashier",
    }));
  });
  const next = async () => fireEvent.click(await screen.findByText("drawer.reviewNext"));
  await screen.findByText("drawer.reviewNext");
  if (screen.queryByText("drawer.reviewHeld")) await next();
  await checkSale();
  fireEvent.click(screen.getByRole("radio", { name: /fully accounted/ }));
  await next();
  await screen.findByText("drawer.reviewHold");
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  await next();
  const save = await checkSale();
  expect(screen.getByRole("radio", { name: /fully accounted/ })).not.toBeChecked();
  expect(save).toBeDisabled();
  await next();
  await screen.findByText("drawer.reviewHold");
  fireEvent.click(await checkSale());
  await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
  expect(calls.resolveTicket).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "held", observed: [] }));
  expect(localStorage.getItem(holdKey(other))).toBeNull();
  expect(journal()[0]).toContain("10.00");
  expect(unresolvedCount("shop")).toBe(1);
});

it("resumes cleanup of an uncertain legacy return only after confirmed supervisor review", () => {
  localStorage.clear();
  const marker = cashReturnKey(scope, draft.commandId);
  localStorage.setItem(marker, JSON.stringify([deviceId(), ""]));
  saveDraft(scope, { ...draft, cashText: "", cashReceived: 0 });
  const [ticket] = deviceTickets("shop");
  expect(ticket.uncertainCash).toEqual({ previous: null, alternative: null });
  expect(ticket.tenders()).toEqual([]);
  expect(() => ticket.beginReview()).toThrow();
  ticket.beginReview(true);
  const lock = localStorage.getItem(reviewKey(scope))!;
  expect(() => clearReviewedCash(scope, ticket.identity.key, lock)).toThrow();
  const failure = vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("Interrupted"); });
  try {
    expect(() => ticket.finish("confirmed", true)).toThrow("Interrupted");
  } finally { failure.mockRestore(); }
  expect(localStorage.getItem(completionKey(scope))).toBe(ticket.identity.key);
  expect(localStorage.getItem(marker)).not.toBeNull();
  expect(clearReviewedCash(scope, ticket.identity.key, lock)).toBe(true);
  expect(localStorage.getItem(marker)).toBeNull();
  expect(unresolvedCount("shop")).toBe(0);
});

it.each(["before inspection", "inspecting", "before save", "reconnecting", "resolving", "unmounted"])(
  "binds device review to its initiating supervisor while %s", async step => {
    localStorage.removeItem(pendingKey(scope));
    const saved = journal();
    const change = () => authTokens.set("merchant", "next-login");
    const match = { status: "unposted", cashier: "Cashier", review: "inspection" };
    calls.inspectTicket.mockImplementation(async () => {
      if (step === "inspecting") change();
      return match;
    });
    calls.resolveTicket.mockImplementation(async () => {
      if (step === "resolving") change();
      return { resolutionId: "decision" };
    });
    if (step === "before inspection") {
      network.status = "offline";
      network.retry.mockImplementationOnce(async () => change());
    }
    const show = () => open(<DeviceReview storeId="shop" onClose={vi.fn()} onDone={calls.completed} />);
    show();
    if (step === "before inspection" || step === "inspecting") {
      await screen.findByText("common.loadError");
      expect(calls.inspectTicket).toHaveBeenCalledTimes(step === "inspecting" ? 1 : 0);
      expect(screen.queryByText("drawer.reviewLocal")).toBeNull();
    } else {
      const save = await checkSale();
      if (step === "before save") change();
      if (step === "reconnecting" || step === "unmounted") {
        network.status = "offline";
        network.retry.mockImplementationOnce(async () => step === "unmounted" ? cleanup() : change());
      }
      await act(async () => { fireEvent.click(save); });
      if (step !== "unmounted") await screen.findByText("drawer.reviewRetry");
    }
    expect(calls.resolveTicket).toHaveBeenCalledTimes(step === "resolving" ? 1 : 0);
    expect(localStorage.getItem(reviewKey(scope)) !== null).toBe(step === "resolving");
    expect(localStorage.getItem(completionKey(scope))).toBeNull();
    expect(journal()).toEqual(saved);
    expect(calls.completed).not.toHaveBeenCalled();
    if (step === "resolving") {
      cleanup();
      authTokens.set("merchant", "supervisor-signed-back-in");
      calls.inspectTicket.mockResolvedValue({ ...match, resolutionId: "decision" });
      show();
      fireEvent.click(await screen.findByText("drawer.reviewSave"));
      await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
      expect(journal()).toEqual([null, null]);
      expect(calls.resolveTicket).toHaveBeenCalledOnce();
    }
  });
