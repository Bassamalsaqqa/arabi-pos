import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authTokens } from "@/services/authTokens";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { RecoveryDialog } from "@/features/pos/components/RecoveryDialog";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { orderBody } from "@/services/approvalOperation";
import { ApiError } from "@/services/http";
import { acceptedKey, draftKey, pendingCheckout, pendingKey, saveDraft, startCheckout, ticketScope, type TicketDraft } from "@/services/ticketStorage";

const network = vi.hoisted(() => ({ status: "online", retry: vi.fn() }));
const auth = vi.hoisted(() => ({ requireSessionCheck: vi.fn(), restricted: false, register: undefined as { id: string } | undefined }));
const calls = vi.hoisted(() => ({
  recoverCheckout: vi.fn(), checkout: vi.fn(), resumeSaleReview: vi.fn(), settleReviewed: vi.fn(),
  listRegisters: vi.fn(), listPinUsers: vi.fn(), settle: vi.fn(), current: vi.fn(), requestPaymentReview: vi.fn(),
  completed: vi.fn(), refresh: vi.fn(), reconciled: vi.fn(), approve: vi.fn(),
}));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { orders: calls, staffAccess: calls, cashSessions: calls } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: { id: "cashier", role: "cashier" }, selectedStore: { id: "shop" }, ...auth }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ refresh: calls.refresh }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => network }));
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
const manager = { id: "manager", role: "manager" as const, username: "layla", name: "Layla" };
const receipt = { id: "order", storeId: "shop", cashSessionId: "drawer", cashierId: "cashier", receiptNumber: "R-000001",
  items: [{ productId: "p", quantity: 1 }], payments: [{ method: "cash", amount: 8, tenderedAmount: 10, changeAmount: 2 }] };
const rejected = (key: string) => new ApiError(422, "validation", "Rejected", { [key]: ["Denied"] });
const journal = () => [acceptedKey(scope), pendingKey(scope)].map(key => localStorage.getItem(key));

function Recovery({ approvalRequired }: { approvalRequired: boolean }) {
  const till = ticketScope("shop", "cashier", auth.register?.id);
  usePosCart(till, "drawer");
  const checkout = usePosCheckout(till, "cashier", "drawer", calls.completed, calls.reconciled, approvalRequired);
  return <RecoveryDialog checkout={checkout} />;
}

function openTill(approvalRequired = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><Recovery approvalRequired={approvalRequired} /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  authTokens.set("merchant", "cashier-login");
  vi.stubGlobal("React", React);
  vi.resetAllMocks();
  network.status = "online";
  auth.restricted = false;
  auth.register = undefined;
  calls.recoverCheckout.mockResolvedValue({ data: null });
  calls.current.mockResolvedValue({ id: "drawer", storeId: "shop", status: "open" });
  calls.listRegisters.mockResolvedValue([]);
  calls.listPinUsers.mockResolvedValue([]);
  calls.resumeSaleReview.mockResolvedValue({ state: "approved", review });
  calls.refresh.mockResolvedValue(undefined);
  localStorage.setItem("pos.v2.device", "sale-device");
  // The cart stores typed cash and calculates the received amount and change at checkout.
  saveDraft(scope, { ...draft, cashReceived: 0, changeDue: 0 });
  startCheckout(scope, { ...buildPosOrderInput(draft, "cashier", "drawer", draft.commandId), expectedRegisterId: null });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("shows the saved split payment before ordinary retry, including cash received, change and card reference", async () => {
  const split: TicketDraft = { ...draft, cashText: "9", cashReceived: 0, changeDue: 0,
    payments: [{ method: "card", amount: 3, terminalConfirmed: true, terminalReference: "004-TERM-83" }] };
  localStorage.clear();
  saveDraft(scope, split);
  startCheckout(scope, buildPosOrderInput({ ...split, cashReceived: 9, changeDue: 4 }, "cashier", "drawer", split.commandId));
  const saved = journal();
  openTill(false);
  await screen.findByText("pos.pendingRetry");
  expect(screen.getByText("access.cashApplied")).toHaveTextContent("5.00");
  expect(screen.getByText("access.returned")).toHaveTextContent("9.00");
  expect(screen.getByText("access.change")).toHaveTextContent("4.00");
  expect(screen.getByText("ledger.referenceTerminal")).toHaveTextContent("004-TERM-83");
  expect(screen.getByText("receipt.method.card")).toHaveTextContent("3.00");
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("keeps an unreadable sale locked and private until a scoped reread can check the original receipt", async () => {
  const command = pendingCheckout(scope)!;
  const saved = journal();
  const key = pendingKey(scope);
  const other = { ...command, cashierId: "another", payments: [{ method: "card", amount: 8, terminalReference: "private" }] };
  localStorage.setItem(pendingKey(ticketScope("shop", "another")), JSON.stringify(other));
  localStorage.setItem(key, "{");
  openTill(false);
  const read = screen.getByRole("button", { name: "pos.retryRead" });
  fireEvent.keyDown(read, { key: "Escape" });
  expect(screen.getByText("pos.unreadableNote")).toBeVisible();
  for (const raw of ["{", "", null, JSON.stringify(other), JSON.stringify({ ...command, payments: [null] })]) {
    if (raw === null) {
      localStorage.removeItem(key);
      fireEvent(window, new StorageEvent("storage", { key }));
    } else localStorage.setItem(key, raw);
    fireEvent.click(read);
    expect(screen.getByRole("alert")).toHaveTextContent("pos.readFailed");
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/private|Coffee/);
    expect(read).toBeEnabled();
    expect(screen.queryByText("pos.pendingRetry")).toBeNull();
    expect(screen.queryByText("pos.checkResult")).toBeNull();
    expect(journal()).toEqual([saved[0], raw]);
    expect(calls.recoverCheckout).not.toHaveBeenCalled();
  }
  localStorage.setItem(key, saved[1]!);
  fireEvent.click(read);
  await screen.findByText("pos.pendingRetry");
  expect(calls.recoverCheckout).toHaveBeenCalledExactlyOnceWith(command.idempotencyKey, command.cashSessionId, command);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("rejects a one-character key change on reread and recovers only the original cash receipt", async () => {
  const command = pendingCheckout(scope)!;
  const saved = journal();
  const key = pendingKey(scope);
  localStorage.setItem(key, "{");
  openTill(false);
  const read = screen.getByText("pos.retryRead");
  const changed = JSON.stringify({ ...command, idempotencyKey: command.idempotencyKey.slice(0, -1) + "x" });
  localStorage.setItem(key, changed);
  fireEvent.click(read);
  expect(screen.getByRole("alert")).toHaveTextContent("pos.readFailed");
  expect(screen.queryByText("pos.pendingRetry")).toBeNull();
  expect(calls.recoverCheckout).not.toHaveBeenCalled();
  expect(journal()).toEqual([saved[0], changed]);
  calls.recoverCheckout.mockResolvedValue({ data: receipt, stock: [{ productId: "p", stockVersion: 2, stockQty: 3, trackStock: true }] });
  localStorage.setItem(key, saved[1]!);
  fireEvent.click(read);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledExactlyOnceWith(receipt, true));
  expect(calls.recoverCheckout).toHaveBeenCalledExactlyOnceWith(command.idempotencyKey, "drawer", command);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
});

it.each([false, true])("rechecks the accepted identity before a stale retry (review required %s)", async approvalRequired => {
  openTill(approvalRequired);
  const retry = await screen.findByText(approvalRequired ? "access.record" : "pos.pendingRetry");
  localStorage.setItem(acceptedKey(scope), JSON.stringify({ ...draft, commandId: "another" }));
  const saved = journal();
  fireEvent.click(retry);
  await screen.findByText("pos.unreadableNote");
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  expect(calls.completed).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("discards a missing-receipt result if the accepted identity changed while looking up", async () => {
  let finish!: (result: { data: null }) => void;
  const lookup = new Promise<{ data: null }>(resolve => { finish = resolve; });
  calls.recoverCheckout.mockReturnValueOnce(lookup);
  openTill(false);
  expect(screen.getByText("common.loading")).toBeDisabled();
  localStorage.setItem(acceptedKey(scope), JSON.stringify({ ...draft, commandId: "another" }));
  fireEvent(window, new StorageEvent("storage", { key: acceptedKey(scope) }));
  await act(async () => { finish({ data: null }); await lookup; });
  await screen.findByText("pos.unreadableNote");
  expect(screen.queryByText("pos.pendingRetry")).toBeNull();
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(calls.recoverCheckout).toHaveBeenCalledTimes(1);
});

it.each(["accepted", "tab"])("keeps an unreadable %s modifier out of cart totals and preserves the journal on reload", async source => {
  const original = journal();
  const broken = JSON.stringify({ ...draft, lines: [{ ...draft.lines[0], modifiers: [null] }] });
  if (source === "accepted") localStorage.setItem(acceptedKey(scope), broken);
  else sessionStorage.setItem(draftKey(scope), broken);
  const saved = journal();
  openTill(false);
  expect(screen.getByText("pos.unreadableNote")).toBeVisible();
  fireEvent.click(screen.getByText("pos.retryRead"));
  expect(screen.getByRole("alert")).toHaveTextContent("pos.readFailed");
  expect(calls.recoverCheckout).not.toHaveBeenCalled();
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
  if (source === "accepted") localStorage.setItem(acceptedKey(scope), original[0]!);
  else {
    expect(sessionStorage.getItem(draftKey(scope))).toBe(broken);
    sessionStorage.removeItem(draftKey(scope));
  }
  fireEvent.click(screen.getByText("pos.retryRead"));
  await screen.findByText("pos.pendingRetry");
  expect(journal()).toEqual(original);
});

it.each(["cash", "same-price product"])("blocks altered %s across repeated retries and reload until the original sale is restored", async change => {
  const original = journal();
  const first = openTill(false);
  const retry = await screen.findByText("pos.pendingRetry");
  const command = pendingCheckout(scope)!;
  if (change === "cash") Object.assign(command.payments[0], { tenderedAmount: 20, changeAmount: 12 });
  else command.items[0].productId = "other";
  localStorage.setItem(pendingKey(scope), JSON.stringify(command));
  const saved = journal();
  fireEvent.click(retry);
  fireEvent.click(await screen.findByText("pos.retryRead"));
  expect(screen.queryByText("pos.pendingRetry")).toBeNull();
  first.unmount();
  openTill(false);
  fireEvent.click(screen.getByText("pos.retryRead"));
  expect(screen.getByRole("alert")).toHaveTextContent("pos.readFailed");
  expect(calls.recoverCheckout).toHaveBeenCalledTimes(1);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
  localStorage.setItem(pendingKey(scope), original[1]!);
  fireEvent.click(screen.getByText("pos.retryRead"));
  await screen.findByText("pos.pendingRetry");
  expect(calls.recoverCheckout).toHaveBeenCalledTimes(2);
  expect(calls.checkout).not.toHaveBeenCalled();
});

it.each([false, true])("hides another register's terminal reference before lookup (restricted %s)", restricted => {
  auth.restricted = restricted;
  const saved = JSON.stringify({ ...pendingCheckout(scope), expectedRegisterId: "another",
    payments: [{ method: "card", amount: 8, terminalConfirmed: true, terminalReference: "private-terminal" }] });
  localStorage.setItem(pendingKey(scope), saved);
  openTill(false);
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/private-terminal|Coffee/);
  expect(screen.getByText("pos.unreadableNote")).toBeVisible();
  expect(screen.queryByText("access.settle")).toBeNull();
  expect(screen.queryByText("access.verifyWithManager")).toBeNull();
  expect(calls.recoverCheckout).not.toHaveBeenCalled();
  expect(localStorage.getItem(pendingKey(scope))).toBe(saved);
});

it("distinguishes explicit counter sales from older register records without an expected register", async () => {
  auth.register = { id: "one" };
  const till = ticketScope("shop", "cashier", "one");
  const command = pendingCheckout(scope)!;
  localStorage.setItem(pendingKey(till), JSON.stringify(command));
  openTill(false);
  const read = screen.getByText("pos.retryRead");
  expect(calls.recoverCheckout).not.toHaveBeenCalled();
  delete command.expectedRegisterId;
  localStorage.setItem(pendingKey(till), JSON.stringify(command));
  fireEvent.click(read);
  await screen.findByText("pos.pendingRetry");
  expect(calls.recoverCheckout).toHaveBeenCalledExactlyOnceWith(command.idempotencyKey, "drawer", command);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(pendingCheckout(till)).toEqual(command);
  const posted = { ...receipt, registerId: auth.register.id };
  calls.recoverCheckout.mockResolvedValue({ data: posted, stock: [{ productId: "p", stockVersion: 2, stockQty: 3, trackStock: true }] });
  fireEvent.click(screen.getByText("pos.checkResult"));
  await waitFor(() => expect(calls.completed).toHaveBeenCalledExactlyOnceWith(posted, true));
  expect(pendingCheckout(till)).toBeNull();
});

it.each([
  { modifiers: [null] },
  { modifiers: [{ groupId: "size", optionId: "large", name: "Large", nameAr: {}, priceDelta: 1 }] },
  { modifiers: [{ groupId: "size", optionId: "large", name: "Large", priceDelta: "1" }] },
  { discount: { type: "percentage", value: 1e308, reasonCode: "promotion" } },
  { lineTotal: { toString: null } },
  { sku: { toString: null } },
])("blocks a malformed item before restricted settlement %j", fields => {
  auth.restricted = true;
  const command = pendingCheckout(scope)!;
  const saved = JSON.stringify({ ...command, items: [{ ...command.items[0], ...fields }] });
  localStorage.setItem(pendingKey(scope), saved);
  openTill();
  expect(screen.getByText("pos.unreadableNote")).toBeVisible();
  expect(screen.queryByText("access.settle")).toBeNull();
  expect(calls.recoverCheckout).not.toHaveBeenCalled();
  expect(localStorage.getItem(pendingKey(scope))).toBe(saved);
});

it("keeps restricted settlement blocked until the ticket discount and modifier can be reviewed", async () => {
  auth.restricted = true;
  calls.listPinUsers.mockResolvedValue([manager]);
  const line = draft.lines[0];
  const modified = { ...draft, lines: [{ ...line, product: { ...line.product, price: 9 },
    modifiers: [{ groupId: "size", optionId: "large", name: "Large", nameAr: "كبير", priceDelta: 1 }] }] };
  localStorage.clear();
  saveDraft(scope, modified);
  const command = startCheckout(scope, { ...buildPosOrderInput(modified, "cashier", "drawer", modified.commandId), expectedRegisterId: null });
  localStorage.setItem(pendingKey(scope), JSON.stringify({ ...command, orderDiscount: { ...command.orderDiscount, value: "20" } }));
  openTill();
  expect(calls.recoverCheckout).not.toHaveBeenCalled();
  localStorage.setItem(pendingKey(scope), JSON.stringify(command));
  fireEvent.click(screen.getByText("pos.retryRead"));
  fireEvent.click(await screen.findByText("access.settle"));
  await screen.findByText(manager.name);
  expect(screen.getByRole("dialog")).toHaveTextContent("Large · 1.00");
  expect(screen.getByRole("dialog")).toHaveTextContent("20%");
  expect(calls.settle).not.toHaveBeenCalled();
  expect(calls.checkout).not.toHaveBeenCalled();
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
  expect(screen.getByText("access.noSupervisorPin")).toBeVisible();
  expect(screen.queryByText("access.verifyWithManager")).toBeNull();
  expect(screen.queryByTestId("request-owner-review")).toBeNull();
  expect(screen.queryByTestId("record-reviewed-payment")).toBeNull();
  first.unmount();
  openTill();
  await screen.findByText("access.reviewUnavailable");
  expect(journal()).toEqual(saved);
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(calls.completed).not.toHaveBeenCalled();
});

it("keeps both records for an equal payment and a different product on the same key", async () => {
  const saved = journal();
  calls.recoverCheckout.mockResolvedValue({ data: { ...receipt, items: [{ productId: "other", quantity: 1 }] } });
  openTill(false);
  await waitFor(() => expect(calls.recoverCheckout).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(calls.completed).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("does not clear a conflicting tender when the same drawer and cashier have a receipt under the key", async () => {
  const saved = journal();
  calls.checkout.mockRejectedValue(rejected("idempotencyKey"));
  openTill(false);
  const retry = await screen.findByText("pos.pendingRetry");
  calls.recoverCheckout.mockResolvedValue({ data: { ...receipt, payments: [{ method: "card", amount: 8 }] } });
  fireEvent.click(retry);
  await waitFor(() => expect(calls.recoverCheckout).toHaveBeenCalledTimes(2));
  expect(calls.completed).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("keeps an accepted tender and its pending key when an ordinary retry lacks a discount grant", async () => {
  const saved = journal();
  calls.listPinUsers.mockResolvedValue([manager]);
  calls.resumeSaleReview.mockResolvedValue({ state: "none" });
  calls.checkout.mockRejectedValue(rejected("approval"));
  openTill();
  fireEvent.click(await screen.findByText("pos.pendingRetry"));
  await screen.findByText("access.reviewUnavailable");
  expect(screen.queryByText("access.verifyWithManager")).toBeNull();
  expect(calls.listPinUsers).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
  expect(calls.checkout).toHaveBeenCalledTimes(1);
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  expect(calls.completed).not.toHaveBeenCalled();
});

async function requestAccountApproval(method: "debt" | "store_credit", format = "current") {
  localStorage.clear();
  // Random device IDs can contain the synthetic PIN checked below.
  localStorage.setItem("pos.v2.device", "account-device");
  const ticket = { ...draft, cashText: "", cashReceived: 0, changeDue: 0, customerId: "buyer",
    payments: [{ method, amount: 8, customerId: "buyer" }] };
  saveDraft(scope, ticket);
  let original = startCheckout(scope, { ...buildPosOrderInput(ticket, "cashier", "drawer", ticket.commandId), expectedRegisterId: null });
  if (format === "missing total") delete original.items[0].lineTotal;
  if (format === "reordered") {
    const { idempotencyKey, ...body } = original;
    const { quantity, ...details } = body.items[0];
    original = { idempotencyKey, ...body, items: [{ quantity, ...details }], payments: [{ customerId: "buyer", amount: 8, method }] };
  }
  localStorage.setItem(pendingKey(scope), JSON.stringify(original));
  const saved = journal();
  calls.listPinUsers.mockResolvedValue([manager]);
  calls.checkout.mockRejectedValueOnce(rejected("approval"));
  calls.approve.mockResolvedValue({ token: "fresh-grant" });
  openTill();
  fireEvent.click(await screen.findByText("pos.pendingRetry"));
  fireEvent.click(await screen.findByText("approval.request"));
  await screen.findByText(manager.name);
  expect(screen.getByRole("dialog")).toHaveTextContent("receipt.method." + method);
  expect(screen.getByRole("dialog")).toHaveTextContent("20%");
  expect(screen.getByRole("dialog")).toHaveTextContent("access.ticketDiscount · 2.00");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(journal()).toEqual(saved);
  fireEvent.change(screen.getByLabelText("staff.pin"), { target: { value: "٤٢٣١" } });
  return original;
}

it.each([
  ["debt", "current"], ["store_credit", "current"], ["debt", "missing total"], ["store_credit", "missing total"],
  ["debt", "reordered"], ["store_credit", "reordered"],
] as const)("renews the discount grant on the unchanged saved %s sale (%s)", async (method, format) => {
  const original = await requestAccountApproval(method, format);
  const posted = { ...receipt, customerId: "buyer", payments: original.payments };
  calls.checkout.mockResolvedValue({ data: posted, stock: [] });
  fireEvent.click(screen.getByText("approval.authorize"));
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(posted, true));
  expect(calls.approve).toHaveBeenCalledExactlyOnceWith(manager.id, "4231", "pos.discount",
    { path: "orders", body: orderBody(original), total: 8, discount: 2 });
  expect(calls.checkout).toHaveBeenCalledTimes(2);
  expect(calls.checkout).toHaveBeenLastCalledWith({ ...original, approvalToken: "fresh-grant" }, "shop");
  expect(JSON.stringify(calls.checkout.mock.calls[1][0])).toBe(JSON.stringify({ ...original, approvalToken: "fresh-grant" }));
  expect(calls.resumeSaleReview).not.toHaveBeenCalled();
  expect(calls.settle).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/4231|fresh-grant/);
});

it("refuses to apply a discount grant after the saved checkout changes", async () => {
  const original = await requestAccountApproval("debt");
  localStorage.setItem(pendingKey(scope), JSON.stringify({ ...original, note: "Changed" }));
  const saved = journal();
  fireEvent.click(screen.getByText("approval.authorize"));
  await waitFor(() => expect(calls.recoverCheckout).toHaveBeenCalledTimes(3));
  expect(calls.approve).not.toHaveBeenCalled();
  expect(calls.checkout).toHaveBeenCalledTimes(1);
  expect(calls.completed).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("keeps an uncertain account sale pending without persisting a new discount grant", async () => {
  const original = await requestAccountApproval("store_credit");
  const saved = journal();
  calls.checkout.mockRejectedValueOnce(new ApiError(0, "unknown", "Lost reply"));
  calls.recoverCheckout.mockRejectedValueOnce(new ApiError(0, "unknown", "Offline"));
  fireEvent.click(screen.getByText("approval.authorize"));
  await waitFor(() => expect(calls.recoverCheckout).toHaveBeenCalledTimes(3));
  expect(calls.checkout).toHaveBeenLastCalledWith({ ...original, approvalToken: "fresh-grant" }, "shop");
  expect(journal()).toEqual(saved);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/4231|fresh-grant/);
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
  expect(calls.checkout).toHaveBeenCalledWith({ ...original, approvalToken: undefined }, "shop");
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

async function confirmWithManager() {
  fireEvent.click(await screen.findByText("access.verifyWithManager"));
  await screen.findByText(manager.name);
  const record = screen.getByTestId("approve-verified");
  expect(record).toBeDisabled();
  fireEvent.change(screen.getByLabelText("access.reason"), { target: { value: "  Matched the payment  " } });
  fireEvent.change(screen.getByLabelText("staff.pin"), { target: { value: "٤٢٣١" } });
  expect(record).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(record).toBeEnabled();
  expect(calls.settle).not.toHaveBeenCalled();
  return record;
}

it("offers a newly available manager only for the original unposted sale and requires fresh verification", async () => {
  const original = pendingCheckout(scope)!;
  const operation = { path: "orders", idempotencyKey: original.idempotencyKey, body: orderBody(original) };
  const saved = journal();
  calls.resumeSaleReview.mockResolvedValue({ state: "unavailable" });
  calls.listPinUsers.mockResolvedValueOnce([{ ...manager, role: "cashier" }]).mockResolvedValue([manager]);
  calls.settle.mockResolvedValue(receipt);
  openTill();
  await screen.findByText("access.noSupervisorPin");
  expect(screen.queryByText("access.verifyWithManager")).toBeNull();
  fireEvent.click(screen.getByText("pos.checkResult"));
  const record = await confirmWithManager();
  const summary = screen.getByRole("dialog");
  for (const value of ["2.00", "8.00", "10.00", "20%", "discount.reason.promotion"]) expect(summary).toHaveTextContent(value);
  expect(journal()).toEqual(saved);
  fireEvent.click(record);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(receipt, true));
  expect(calls.resumeSaleReview).toHaveBeenLastCalledWith(operation);
  expect(calls.listPinUsers).toHaveBeenCalledTimes(3);
  expect(calls.settle).toHaveBeenCalledTimes(1);
  expect(calls.settle).toHaveBeenCalledWith({
    operation, approverUserId: manager.id, pin: "4231", reason: "Matched the payment", verified: true,
  });
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(calls.settleReviewed).not.toHaveBeenCalled();
  expect(calls.requestPaymentReview).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/4231|Matched the payment|temporary-decision/);
});

it("shows a confirmed card reference and recovers the original receipt after a lost PIN settlement reply", async () => {
  const card: TicketDraft = { ...draft, cashText: "", cashReceived: 0, changeDue: 0,
    payments: [{ method: "card", amount: 8, terminalConfirmed: true, terminalReference: "terminal-83" }] };
  localStorage.clear();
  saveDraft(scope, card);
  const original = startCheckout(scope, { ...buildPosOrderInput(card, "cashier", "drawer", card.commandId), expectedRegisterId: null });
  const cardReceipt = { ...receipt, payments: card.payments };
  calls.resumeSaleReview.mockResolvedValue({ state: "unavailable" });
  calls.listPinUsers.mockResolvedValue([manager]);
  calls.settle.mockImplementation(async () => {
    calls.recoverCheckout.mockResolvedValue({ data: cardReceipt });
    throw new ApiError(0, "unknown", "Reply lost");
  });
  openTill();
  const record = await confirmWithManager();
  expect(screen.getByRole("dialog")).toHaveTextContent("terminal-83");
  fireEvent.click(record);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(cardReceipt, true));
  expect(calls.settle).toHaveBeenCalledTimes(1);
  expect(calls.settle.mock.calls[0][0].operation).toEqual({
    path: "orders", idempotencyKey: original.idempotencyKey, body: orderBody(original),
  });
  expect(calls.checkout).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
});

it("checks for an ordinary winner again on Record before submitting supervisor credentials", async () => {
  calls.resumeSaleReview.mockResolvedValue({ state: "unavailable" });
  calls.listPinUsers.mockResolvedValue([manager]);
  openTill();
  const record = await confirmWithManager();
  calls.recoverCheckout.mockResolvedValue({ data: receipt });
  fireEvent.click(record);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(receipt, true));
  expect(calls.settle).not.toHaveBeenCalled();
  expect(journal()).toEqual([null, null]);
});

it.each(["drawer", "register", "device", "tender", "unconfirmed card", "missing accepted payment"])(
  "does not offer supervisor recording after a mismatch in the %s", async change => {
    const command = pendingCheckout(scope)!;
    if (change === "drawer") command.cashSessionId = "next-drawer";
    if (change === "register") command.expectedRegisterId = "other";
    if (change === "device") command.idempotencyKey = "another-device.original";
    if (change === "tender") Object.assign(command.payments[0], { tenderedAmount: 11, changeAmount: 3 });
    if (change === "missing accepted payment") localStorage.removeItem(acceptedKey(scope));
    if (change === "unconfirmed card") {
      command.payments = [{ method: "cash", amount: 3, tenderedAmount: 3, changeAmount: 0 },
        { method: "card", amount: 5, terminalConfirmed: false }];
      localStorage.setItem(acceptedKey(scope), JSON.stringify({ ...draft, payments: command.payments, cashText: "" }));
    }
    localStorage.setItem(pendingKey(scope), JSON.stringify(command));
    const saved = journal();
    calls.resumeSaleReview.mockResolvedValue({ state: "unavailable" });
    calls.listPinUsers.mockResolvedValue([manager]);
    openTill();
    if (change === "device" || change === "drawer" || change === "register" || change === "tender") {
      expect(screen.getByText("pos.unreadableNote")).toBeVisible();
      expect(calls.recoverCheckout).not.toHaveBeenCalled();
    } else await screen.findByText("access.reviewUnavailable");
    expect(screen.queryByText("access.verifyWithManager")).toBeNull();
    expect(screen.queryByText("pos.pendingRetry")).toBeNull();
    expect(calls.settle).not.toHaveBeenCalled();
    expect(journal()).toEqual(saved);
  },
);

it.each(["different supervisor", "changed identity", "closed drawer", "different branch", "new register", "changed pending sale", "changed cash", "lost match", "live review"])(
  "drops the confirmation without posting when a final check finds a %s", async change => {
    calls.resumeSaleReview.mockResolvedValue({ state: "unavailable" });
    calls.listPinUsers.mockResolvedValue([manager]);
    openTill();
    const record = await confirmWithManager();
    if (change === "different supervisor") calls.listPinUsers.mockResolvedValue([{ ...manager, id: "replacement" }]);
    if (change === "changed identity") calls.listPinUsers.mockResolvedValue([{ ...manager, username: "changed" }]);
    if (change === "closed drawer") calls.current.mockResolvedValue(null);
    if (change === "different branch") calls.current.mockResolvedValue({ id: "drawer", status: "open", storeId: "other" });
    if (change === "new register") calls.listRegisters.mockResolvedValue([{ id: "new", active: true, storeId: "shop" }]);
    if (change === "lost match") calls.resumeSaleReview.mockResolvedValue({ state: "none" });
    if (change === "live review") calls.resumeSaleReview.mockResolvedValue({ state: "approved", review });
    if (change === "changed pending sale") localStorage.setItem(pendingKey(scope), JSON.stringify({ ...pendingCheckout(scope), note: "changed" }));
    if (change === "changed cash") localStorage.setItem(acceptedKey(scope), JSON.stringify({ ...draft, cashText: "12" }));
    const saved = journal();
    fireEvent.click(record);
    await screen.findByText(change === "changed cash" ? "pos.unreadableNote" : "pos.checkResult");
    expect(screen.queryByLabelText("staff.pin")).toBeNull();
    expect(screen.queryByText("pos.pendingRetry")).toBeNull();
    expect(calls.settle).not.toHaveBeenCalled();
    expect(calls.settleReviewed).not.toHaveBeenCalled();
    expect(calls.checkout).not.toHaveBeenCalled();
    expect(journal()).toEqual(saved);
  },
);

it("keeps the tender after a wrong PIN and requires the supervisor to confirm again", async () => {
  const saved = journal();
  calls.resumeSaleReview.mockResolvedValue({ state: "unavailable" });
  calls.listPinUsers.mockResolvedValue([{ ...manager, role: "owner" }]);
  calls.settle.mockRejectedValueOnce(rejected("pin")).mockResolvedValue(receipt);
  openTill();
  const record = await confirmWithManager();
  fireEvent.click(record);
  await screen.findByText("staff.wrongPin");
  expect(screen.getByLabelText("staff.pin")).toHaveValue("");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(journal()).toEqual(saved);
  fireEvent.change(screen.getByLabelText("staff.pin"), { target: { value: "5678" } });
  expect(record).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(record);
  await waitFor(() => expect(calls.completed).toHaveBeenCalledWith(receipt, true));
  expect(calls.settle).toHaveBeenCalledTimes(2);
  expect(calls.settle.mock.calls[1][0]).toEqual({ ...calls.settle.mock.calls[0][0], pin: "5678" });
});

it.each(["branch", "register", "cashier", "drawer", "unknown result"])(
  "retains both records when the final receipt check returns a different %s", async change => {
    const saved = journal();
    calls.resumeSaleReview.mockResolvedValue({ state: "unavailable" });
    calls.listPinUsers.mockResolvedValue([manager]);
    openTill();
    const record = await confirmWithManager();
    const field = { branch: "storeId", register: "registerId", cashier: "cashierId", drawer: "cashSessionId" }[change];
    calls.recoverCheckout.mockResolvedValue(field ? { data: { ...receipt, [field]: "different" } } : {});
    fireEvent.click(record);
    await screen.findByText("pos.checkResult");
    expect(calls.settle).not.toHaveBeenCalled();
    expect(calls.completed).not.toHaveBeenCalled();
    expect(journal()).toEqual(saved);
  },
);

it.each(["resume", "staff", "confirm", "recheck", "decision"])("discards supervisor checks across a login change at %s", async stage => {
  const saved = journal();
  const unavailable = { state: "unavailable" };
  const switchLogin = () => authTokens.set("merchant", "fresh-login");
  calls.resumeSaleReview.mockResolvedValue(unavailable);
  calls.listPinUsers.mockResolvedValue([manager]);
  if (stage === "resume") calls.resumeSaleReview.mockImplementationOnce(async () => { switchLogin(); return unavailable; });
  if (stage === "staff") calls.listPinUsers.mockImplementationOnce(async () => { switchLogin(); return [manager]; });
  const client = new QueryClient();
  const { result } = renderHook(() => usePosCheckout(scope, "cashier", "drawer", calls.completed, calls.reconciled, true),
    { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  await waitFor(() => expect(result.current.busy).toBe(false));
  if (stage === "resume" || stage === "staff") {
    expect(result.current.supervisors).toBeUndefined();
  } else {
    expect(result.current.isSaleCurrent()).toBe(true);
    if (stage === "confirm") switchLogin();
    if (stage === "recheck") calls.recoverCheckout.mockImplementationOnce(async () => { switchLogin(); return { data: null }; });
    if (stage === "decision") calls.resumeSaleReview.mockImplementationOnce(async () => { switchLogin(); return unavailable; });
    await expect(result.current.verifySupervisor(manager)).rejects.toThrow();
  }
  expect(result.current.isSaleCurrent()).toBe(false);
  expect(calls.recoverCheckout).toHaveBeenCalledTimes(["recheck", "decision"].includes(stage) ? 2 : 1);
  expect(calls.resumeSaleReview).toHaveBeenCalledTimes(stage === "decision" ? 2 : 1);
  for (const method of [calls.current, calls.listRegisters, calls.listPinUsers]) {
    expect(method).toHaveBeenCalledTimes(stage === "resume" ? 0 : 1);
  }
  expect(calls.settle).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
});

it("keeps the account ticket and withholds the supervisor PIN after a new login during reconnect", async () => {
  await requestAccountApproval("debt");
  const saved = journal();
  network.status = "offline";
  network.retry.mockImplementationOnce(async () => authTokens.set("merchant", "new-cashier-login"));
  await act(async () => { fireEvent.click(screen.getByText("approval.authorize")); });
  expect(network.retry).toHaveBeenCalledOnce();
  expect(calls.approve).not.toHaveBeenCalled();
  expect(calls.checkout).toHaveBeenCalledOnce();
  expect(journal()).toEqual(saved);
  expect(calls.completed).not.toHaveBeenCalled();
});
