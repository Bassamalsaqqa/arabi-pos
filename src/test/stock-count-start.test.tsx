import * as React from "react";
import { webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionQueries } from "@/app/SessionQueries";
import { NewCountDialog } from "@/features/stock-counts/NewCountDialog";
import { I18nProvider } from "@/i18n/I18nProvider";
import { remoteStockCountsApi as counts } from "@/services/api/stockCounts.remote";
import { authTokens } from "@/services/authTokens";
import { reserveDocument } from "@/services/documentPost";
import { ApiError, apiRequest } from "@/services/http";
import { documentScope, setPreferenceScope } from "@/services/preferences";
import type { AuthSession } from "@/types";

vi.mock("@/services/api", async () => ({ api: {
  stockCounts: (await import("@/services/api/stockCounts.remote")).remoteStockCountsApi,
  products: { list: async () => [
    { id: "item", name: "Tea", nameAr: "شَاي", sku: "T", barcode: "4012", trackStock: true },
    { id: "other", name: "Tea service", trackStock: false },
  ] },
} }));
vi.mock("@/services/http", async original => ({ ...await original<typeof import("@/services/http")>(), apiRequest: vi.fn() }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: { id: "shop", settings: { localization: { timezone: "UTC" } } } }) }));

const send = vi.mocked(apiRequest);
const scope = (user = "owner") => setPreferenceScope({ tenant: { id: "tenant" }, selectedStore: { id: "shop" },
  user: { id: user }, register: { id: "till" } } as AuthSession);
const name = "Full count · 2026-01-31";
const input = { name, type: "full" as const, notes: "Shelf A" };
const result = { ...input, id: "count", storeId: "shop", status: "counting", totalLines: 1, items: [{ productId: "item" }] };

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("crypto", webcrypto);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-31T23:59:59Z"));
  localStorage.setItem("pos.locale", "en");
  scope();
  send.mockReset();
});
afterEach(() => {
  cleanup();
  setPreferenceScope(null);
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show() {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const view = render(<SessionQueries><I18nProvider>
    <NewCountDialog onClose={onClose} onSaved={onSaved} />
  </I18nProvider></SessionQueries>);
  return { ...view, onSaved, onClose };
}

async function loseResponse(error: Error, typed = false) {
  send.mockRejectedValueOnce(error);
  const view = show();
  if (typed) fireEvent.change(screen.getByLabelText("Count name"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Note"), { target: { value: input.notes } });
  fireEvent.click(screen.getByRole("button", { name: "Start count" }));
  await screen.findByRole("button", { name: "Try again" });
  vi.setSystemTime(new Date("2026-02-01T00:00:01Z"));
  fireEvent.focus(window);
  expect(screen.getByRole("combobox")).toBeDisabled();
  return view;
}

it.each([
  [new Error("interrupted"), new ApiError(429, "throttled", "Rate limited")],
  [new ApiError(408, "TIMEOUT", "Timeout"), new ApiError(403, "forbidden", "Access denied")],
  [new ApiError(422, "NON_JSON_RESPONSE", "Bad response"), new ApiError(409, "store_changed", "Store changed")],
  [new ApiError(500, "SERVER_ERROR", "Failed"), new ApiError(422, "validation_failed", "Mismatch", { idempotencyKey: ["Used"] })],
])("retains an uncertain count across midnight and retry failure %s / %s", async (lost, denied) => {
  const view = await loseResponse(lost);
  send.mockRejectedValueOnce(denied).mockResolvedValueOnce(result);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByRole("combobox")).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(/may already be saved/i);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(view.onSaved).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledTimes(3);
  expect(counts.pendingCreate()).toBeNull();
  const key = new Headers(send.mock.calls[0][1]?.headers).get("Idempotency-Key");
  expect(key).toBeTruthy();
  for (const [path, request] of send.mock.calls) {
    expect(path).toBe("stock-counts");
    expect(request?.body).toEqual(input);
    expect(new Headers(request?.headers).get("Idempotency-Key")).toBe(key);
  }
});

it.each([["overlap", false], ["productIds", true]] as const)(
  "restores a closed count and permits edits only after %s rejection", async (field, typed) => {
    const view = await loseResponse(new Error("lost"), typed);
    const original = counts.pendingCreate();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(view.onClose).toHaveBeenCalledOnce();
    view.unmount();
    sessionStorage.clear();
    scope("other");
    expect(counts.pendingCreate()).toBeNull();
    scope();
    expect(counts.pendingCreate()).toEqual(original);
    show();
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByLabelText("Note")).toHaveValue(input.notes);
    send.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Rejected", { [field]: ["Changed"] }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const type = screen.getByRole("combobox");
    await waitFor(() => expect(type).toBeEnabled());
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect(counts.pendingCreate()).toBeNull();
    fireEvent.change(type, { target: { value: "cycle" } });
    fireEvent.click(await screen.findByRole("checkbox"));
    send.mockResolvedValueOnce({ ...result, type: "cycle", name: typed ? name : "Cycle count · 2026-02-01" });
    fireEvent.click(screen.getByRole("button", { name: "Start count" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send.mock.calls[2][1]?.body).toEqual({ type: "cycle", name: typed ? name : "Cycle count · 2026-02-01",
      productIds: ["item"], notes: input.notes });
    expect(send.mock.calls[2][1]?.headers).not.toEqual(send.mock.calls[0][1]?.headers);
    expect(counts.pendingCreate()).toBeNull();
  },
);

it("keeps an adopted reservation through a throttle and a mismatched response", async () => {
  const { key } = await reserveDocument("stock-counts", input);
  send.mockRejectedValueOnce(new ApiError(429, "throttled", "Rate limited"))
    .mockResolvedValueOnce({ ...result, storeId: "elsewhere" });
  await expect(counts.create(input)).rejects.toThrow();
  expect(counts.pendingCreate()).toEqual({ key, body: input });
  await expect(counts.create({ ...input, name: "Changed" }, key)).rejects.toThrow();
  await expect(counts.create(input, key)).rejects.toThrow();
  expect(counts.pendingCreate()).toEqual({ key, body: input });
  expect(send).toHaveBeenCalledTimes(2);
});

it("does not submit a reservation under a replacement login", async () => {
  const posting = counts.create(input);
  authTokens.set("merchant", "replacement");
  await expect(posting).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});

it("keeps an unreadable pending count intact and blocks another start", async () => {
  const slot = "pos.unconfirmed." + documentScope() + ".stock-counts";
  localStorage.setItem(slot, "broken");
  show();
  expect(screen.getByRole("alert")).toHaveTextContent(/read the saved entry/i);
  expect(screen.getByRole("button", { name: "Start count" })).toBeDisabled();
  await expect(counts.create(input)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(localStorage.getItem(slot)).toBe("broken");
});

it("closes a stale retry instead of converting another tab's confirmed count into a fresh draft", async () => {
  const view = await loseResponse(new Error("lost"));
  const pending = counts.pendingCreate();
  if (!pending || pending === "unavailable") throw new Error("Missing pending count");
  send.mockResolvedValueOnce(result);
  await counts.create(pending.body, pending.key);
  expect(counts.pendingCreate()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(view.onClose).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledTimes(2);
});

it("keeps tracked selections while changing language, barcode and SKU filters", async () => {
  show();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "cycle" } });
  const search = screen.getByLabelText("Name, barcode or SKU");
  const filter = (value: string) => fireEvent.change(search, { target: { value } });
  const tea = await screen.findByRole("checkbox");
  filter("شاي");
  fireEvent.click(tea);
  filter("service");
  expect(screen.queryByRole("checkbox")).toBeNull();
  for (const term of ["٤٠١٢", "tea", "T 4012", ""]) {
    filter(term);
    expect(screen.getByRole("checkbox")).toBeChecked();
  }
});
