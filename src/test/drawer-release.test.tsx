import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CashSessionsPage from "@/features/cash-sessions/CashSessionsPage";
import { branchTickets, terminalKey, ticketScope } from "@/services/ticketStorage";

const abilities = vi.hoisted(() => ["*"]);
const reads = vi.hoisted(() => ({
  cards: vi.fn(), collections: vi.fn(), stats: vi.fn(), history: vi.fn(), registers: vi.fn(),
}));
vi.mock("@/services/api", () => ({ api: {
  cashSessions: {
    current: async () => ({ id: "shift", storeId: "shop", openedAt: "2026-01-01T09:00:00Z" }),
    list: reads.history, pendingCardReturns: reads.cards, stats: reads.stats,
  },
  customerDebts: { pendingReturns: reads.collections },
  staffAccess: { listRegisters: reads.registers, listPinUsers: async () => [] },
} }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({
  user: { id: "owner", role: "owner" }, selectedStore: { id: "shop" }, abilities,
}) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: { id: "shop" } }), useCurrency: () => "ILS" }));
vi.mock("@/hooks/useRecordParam", () => ({ useRecordParam: () => [] }));
vi.mock("@/i18n/I18nProvider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }), formatMoney: String,
}));

const lock = terminalKey(branchTickets("shop") + "payment.order");
const tender = ticketScope("shop", "cashier") + ".order.tender";
const claim = { id: "claim", cashSessionId: "shift", number: "R-1", payments: [], amount: 10 };
const close = () => screen.getByRole("button", { name: "session.close" });
function release(key: string) {
  act(() => {
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  });
}
async function drawer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><CashSessionsPage /></QueryClientProvider>);
  await waitFor(() => expect(screen.getByTestId("cash-movement")).toBeEnabled());
  return client;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.resetAllMocks();
  abilities.splice(0, abilities.length, "*");
  reads.cards.mockResolvedValue([]);
  reads.collections.mockResolvedValue([]);
  reads.stats.mockResolvedValue({ review: "fresh", blindClose: true });
  reads.registers.mockResolvedValue([]);
  reads.history.mockResolvedValue([]);
  localStorage.setItem(lock, "peer");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each(["cards", "collections"] as const)("rechecks %s only after the last local blocker clears", async kind => {
  reads[kind].mockResolvedValueOnce([claim]);
  localStorage.setItem(tender, "another employee's opaque record");
  const other = ticketScope("shop-2", "cashier") + ".order.tender";
  localStorage.setItem(other, "other");
  await drawer();
  await screen.findByText("R-1", { selector: "bdi" });
  expect(close()).toBeDisabled();
  release(other);
  release(tender);
  expect(reads[kind]).toHaveBeenCalledTimes(1);
  expect(close()).toBeDisabled();
  release(lock);
  await waitFor(() => expect(close()).toBeEnabled());
  for (const read of [reads.cards, reads.collections, reads.stats]) expect(read).toHaveBeenCalledTimes(2);
  for (const read of [reads.history, reads.registers]) expect(read).toHaveBeenCalledTimes(1);
});

it("supersedes an unfinished initial GET and ignores its late claim after completion", async () => {
  let finish!: (claims: typeof claim[]) => void;
  const stale = new Promise<typeof claim[]>(resolve => { finish = resolve; });
  reads.cards.mockReturnValueOnce(stale);
  const client = await drawer();
  release(lock);
  await waitFor(() => expect(close()).toBeEnabled());
  await act(async () => { finish([claim]); await stale; });
  expect(client.getQueryData(["session", "card-returns", "shop", "owner"])).toEqual([]);
  expect(close()).toBeEnabled();
});

it("keeps close disabled when a peer cancels the prompt but the claim survives", async () => {
  await drawer();
  reads.collections.mockResolvedValue([claim]);
  release(lock);
  await screen.findByText("R-1", { selector: "bdi" });
  expect(close()).toBeDisabled();
});

it("does not authorize close with cached empty lists while rechecking or after a failed read", async () => {
  await drawer();
  let fail!: () => void;
  reads.cards.mockReturnValueOnce(new Promise((_, reject) => { fail = () => reject(new Error("offline")); }));
  release(lock);
  await waitFor(() => expect(reads.cards).toHaveBeenCalledTimes(2));
  expect(close()).toBeDisabled();
  await act(async () => { fail(); });
  await screen.findByRole("alert");
  expect(close()).toBeDisabled();
});

it("waits for fresh figures without fetching either unauthorized list", async () => {
  abilities.splice(0, abilities.length, "pos.sell");
  await drawer();
  let finish!: () => void;
  reads.stats.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ review: "after", blindClose: true });
  }));
  release(lock);
  await waitFor(() => expect(reads.stats).toHaveBeenCalledTimes(2));
  expect(close()).toBeDisabled();
  await act(async () => { finish(); });
  await waitFor(() => expect(close()).toBeEnabled());
  expect(reads.cards).not.toHaveBeenCalled();
  expect(reads.collections).not.toHaveBeenCalled();
});
