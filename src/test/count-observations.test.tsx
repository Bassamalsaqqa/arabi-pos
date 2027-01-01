import * as React from "react";
import { webcrypto } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { draftSlot } from "@/features/stock-counts/draftStorage";
import { useCountDrafts } from "@/features/stock-counts/useCountDrafts";
import { remoteStockCountsApi as counts } from "@/services/api/stockCounts.remote";
import { authTokens } from "@/services/authTokens";
import { reserveDocument } from "@/services/documentPost";
import { ApiError, apiRequest } from "@/services/http";
import { setPreferenceScope } from "@/services/preferences";
import type { AuthSession, CountObservationLine, StockCount, StockCountItem } from "@/types";

vi.mock("@/services/api", async () => ({ api: { stockCounts: (await import("@/services/api/stockCounts.remote")).remoteStockCountsApi } }));
vi.mock("@/services/http", async importOriginal => ({ ...await importOriginal<typeof import("@/services/http")>(), apiRequest: vi.fn() }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const send = vi.mocked(apiRequest);
const path = "stock-counts/c/items";
const row = (id: string): StockCountItem => ({
  id, productId: "p" + id, productName: "Milk", barcode: id, unit: "piece", available: true,
  revision: 0, stockVersion: 1, expectedQuantity: 5, currentQuantity: 5, countedQuantity: null,
  variance: null, countedVersion: null, atCount: null, countedAt: null,
});
const saved = (id: string): StockCountItem => ({
  ...row(id), countedQuantity: 0, variance: -5, atCount: 5, countedAt: "2026-12-01T12:00:00Z", countedVersion: 1, revision: 1,
});
const line = (itemId: string) => ({ itemId, input: { reviewVersion: 0, revision: 0, stockVersion: 1, scannedCodes: [itemId], countedQuantity: 0 } });
const linesOf = (body: unknown) => (body as { lines: (CountObservationLine & { key: string })[] }).lines;

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  send.mockReset();
  vi.mocked(toast.success).mockClear();
});
afterEach(() => {
  cleanup();
  setPreferenceScope(null);
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function sheet(size: number) {
  const items = Array.from({ length: size }, (_, i) => row(String(i + 1)));
  const count: StockCount = { id: "c", name: "Shelf", storeId: "s", type: "full", status: "counting",
    createdAt: "2026-12-01", totalLines: size, countedLines: 0, reviewVersion: 0, items };
  const slot = draftSlot("c");
  sessionStorage.setItem(slot, JSON.stringify(Object.fromEntries(items.map(({ id }) =>
    [id, { text: "٠", revision: 0, stockVersion: 1, scannedCodes: [id] }]))));
  return mount(count);
}

function mount(count: StockCount) {
  const onSaved = vi.fn();
  const refresh = vi.fn(async () => {});
  const client = new QueryClient();
  const { result, unmount } = renderHook(() => useCountDrafts(count, onSaved, refresh), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { count, unmount, onSaved, refresh, slot: draftSlot(count.id), result, save: () => result.current.save.mutateAsync() };
}

it.each([40, 101])("posts %i observations in order with a single PATCH for the final lone row", async size => {
  const ui = sheet(size);
  send.mockImplementation(async (url, options) => {
    if (url !== path) return { data: saved("101") };
    const lines = linesOf(options?.body);
    return { data: { items: lines.map(l => saved(l.itemId)), stopped: null } };
  });
  await act(async () => { await ui.save(); });
  expect(send.mock.calls.map(([url]) => url)).toEqual(size === 40 ? [path] : [path, path, path + "/101?line=1"]);
  expect(send.mock.calls[0][1]).toMatchObject({ method: "PATCH", auth: "merchant" });
  expect(send.mock.calls[0][1]?.headers).toBeUndefined();
  const lines = linesOf(send.mock.calls[0][1]?.body);
  expect(lines).toHaveLength(Math.min(50, size));
  expect(lines[0]).toEqual({ ...line("1"), key: expect.any(String) });
  expect(new Set(lines.map(l => l.key)).size).toBe(lines.length);
  expect(ui.onSaved.mock.lastCall?.[0].countedLines).toBe(size);
  expect(ui.refresh).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});

it("persists the rejected scan and untouched drafts, refreshes once and never posts the next chunk", async () => {
  const ui = sheet(60);
  const stopped = { itemId: "21", status: 422, fields: { "items.0.scannedCodes": ["Changed"] } };
  send.mockResolvedValueOnce({ data: { items: Array.from({ length: 20 }, (_, i) => saved(String(i + 1))), stopped } });
  await act(async () => { await expect(ui.save()).rejects.toMatchObject({ status: 422, fields: stopped.fields }); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(ui.refresh).toHaveBeenCalledTimes(1);
  expect(ui.onSaved.mock.lastCall?.[0].countedLines).toBe(20);
  const drafts = JSON.parse(sessionStorage.getItem(ui.slot)!);
  expect(Object.keys(drafts)).toHaveLength(40);
  expect(drafts["21"].scanInvalid).toBe(true);
  expect(drafts["21"].pending).toBeUndefined();
  expect(drafts["22"].pending).toBeUndefined();
  ui.unmount();
  const restored = mount(ui.count);
  expect(restored.result.current.valid).toBe(false);
  expect(restored.result.current.conflict?.id).toBe("21");
  expect(drafts["60"].text).toBe("٠");
  expect(Object.keys(sessionStorage).filter(k => k.startsWith("pos.post."))).toHaveLength(30);
});

it("keeps exact retry keys on a lost reply, including when switching between single and batch", async () => {
  const ui = sheet(2);
  send.mockRejectedValueOnce(new ApiError(0, "LOST", "Lost response"));
  await act(async () => { await expect(ui.save()).rejects.toThrow("Lost response"); });
  expect(ui.result.current.dirty).toBe(true);
  expect(ui.refresh).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
  const lines = linesOf(send.mock.calls[0][1]?.body);
  send.mockResolvedValueOnce({ data: saved("1") });
  await counts.updateItem("c", "1", line("1").input);
  expect(send.mock.lastCall?.[1]?.headers).toEqual({ "Idempotency-Key": lines[0].key });
  send.mockResolvedValueOnce({ data: { items: [{ ...saved("2"), revision: 2, countedQuantity: 4, variance: -1 }, saved("3")], stopped: null } });
  const retry = await counts.updateItems("c", [line("2"), line("3")]);
  expect(linesOf(send.mock.lastCall?.[1]?.body)[0]).toEqual(lines[1]);
  expect(retry.items[0].countedQuantity).toBe(4);
});

it("retains all keys for ambiguous acknowledgements and refuses duplicate or oversized inputs", async () => {
  const lines = [line("1"), line("2")];
  await expect(counts.updateItems("c", [lines[0], lines[0]])).rejects.toThrow();
  await expect(counts.updateItems("c", Array.from({ length: 51 }, (_, i) => line(String(i))))).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  for (const data of [
    { items: [saved("2"), saved("1")], stopped: null },
    { items: [saved("1")], stopped: null },
    { items: [saved("1"), row("2")], stopped: null },
    { items: [saved("1")], stopped: { itemId: "1", status: 409, fields: {} } },
    { items: [], stopped: { itemId: "1", status: 422, fields: { scannedCodes: "bad" } } },
  ]) {
    send.mockResolvedValueOnce({ data });
    await expect(counts.updateItems("c", lines)).rejects.toMatchObject({ status: 0 });
    expect(sessionStorage.length).toBe(2);
    expect(send.mock.lastCall?.[1]?.body).toEqual(send.mock.calls[0][1]?.body);
  }
});

it("does not post under a new login or apply a late response to a different branch", async () => {
  const pending = counts.updateItems("c", [line("1"), line("2")]);
  authTokens.set("merchant", "new-session");
  await expect(pending).rejects.toThrow("Session changed");
  expect(send).not.toHaveBeenCalled();
  const ui = sheet(51);
  send.mockImplementationOnce(async (_, options) => {
    setPreferenceScope({ tenant: { id: "t" }, user: { id: "u" }, selectedStore: { id: "other" } } as AuthSession);
    return { data: { items: linesOf(options?.body).map(l => saved(l.itemId)), stopped: null } };
  });
  await act(async () => { await expect(ui.save()).rejects.toThrow("Session changed"); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(ui.onSaved).not.toHaveBeenCalled();
  expect(ui.refresh).not.toHaveBeenCalled();
  expect(Object.keys(JSON.parse(sessionStorage.getItem(ui.slot)!))).toHaveLength(51);
  expect(sessionStorage.getItem(draftSlot("c"))).toBeNull();
});

it("replays only the lost middle chunk after reload before posting the final unsent line", async () => {
  const ui = sheet(101);
  const committed = ui.count.items.map(({ id }, i) => i < 100 ? saved(id) : row(id));
  send.mockResolvedValueOnce({ data: { items: committed.slice(0, 50), stopped: null } })
    .mockRejectedValueOnce(new ApiError(0, "LOST", "Lost response"));
  await act(async () => { await expect(ui.save()).rejects.toThrow("Lost response"); });
  ui.unmount();

  const retry = mount({ ...ui.count, items: committed });
  expect(Object.keys(retry.result.current.drafts)).toHaveLength(51);
  expect(retry.result.current.valid).toBe(true);
  expect(retry.result.current.drafts["101"].pending).toBeUndefined();
  act(() => {
    retry.result.current.update(committed[50], "8");
    retry.result.current.scan(committed[50], "new");
  });
  send.mockResolvedValueOnce({ data: { items: committed.slice(50, 100), stopped: null } })
    .mockResolvedValueOnce({ data: saved("101") });
  await act(async () => { await retry.save(); });
  expect(send.mock.calls.map(([url]) => url)).toEqual([path, path, path, path + "/101?line=1"]);
  expect(send.mock.calls[2][1]?.body).toEqual(send.mock.calls[1][1]?.body);
  expect(retry.result.current.dirty).toBe(false);
  expect(sessionStorage.length).toBe(0);
});

it("reports a later count even if the quantity matches and keeps the latest observation", async () => {
  const ui = sheet(2);
  send.mockRejectedValueOnce(new ApiError(0, "LOST", "Lost response"));
  await act(async () => { await expect(ui.save()).rejects.toThrow(); });
  const items = [{ ...saved("1"), revision: 2, countedQuantity: 4, variance: -1 }, { ...saved("2"), revision: 2 }];
  send.mockResolvedValueOnce({ data: { items, stopped: null } });
  await act(async () => { await ui.save(); });
  expect(ui.onSaved.mock.lastCall?.[0].items).toEqual(items);
  expect(ui.result.current.newer).toEqual(["1", "2"]);
  expect(ui.result.current.dirty).toBe(false);
  expect(toast.success).not.toHaveBeenCalled();
});

it("requires a recount after a definite rejection even if the server quantity matches", async () => {
  const ui = sheet(1);
  send.mockRejectedValueOnce(new ApiError(0, "LOST", "Lost response"));
  await act(async () => { await expect(ui.save()).rejects.toThrow(); });
  ui.unmount();
  const retry = mount({ ...ui.count, items: [saved("1")] });
  send.mockRejectedValueOnce(new ApiError(422, "RECOUNT", "Stale", { recount: ["Stale"] }));
  await act(async () => { await expect(retry.save()).rejects.toThrow("Stale"); });
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(retry.result.current.pending).toBe(false);
  expect(retry.result.current.conflict?.id).toBe("1");
  expect(retry.result.current.valid).toBe(false);
  expect(retry.onSaved).not.toHaveBeenCalled();
});

it("never retries with a replacement key when the reservation is missing", async () => {
  const ui = sheet(1);
  send.mockRejectedValueOnce(new ApiError(0, "LOST", "Lost response"));
  await act(async () => { await expect(ui.save()).rejects.toThrow(); });
  sessionStorage.removeItem(Object.keys(sessionStorage).find(k => k.startsWith("pos.post."))!);
  await act(async () => { await expect(ui.save()).rejects.toThrow("Count reservation changed"); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(ui.result.current.conflict?.id).toBe("1");
});

it("stops before chunk two on register assignment and allows a fresh save in the new scope", async () => {
  const session = { tenant: { id: "t" }, user: { id: "u" }, selectedStore: { id: "s" } } as AuthSession;
  setPreferenceScope(session);
  const ui = sheet(51);
  send.mockImplementationOnce(async (_, options) => {
    setPreferenceScope({ ...session, register: { id: "r" } } as AuthSession);
    return { data: { items: linesOf(options?.body).map(l => saved(l.itemId)), stopped: null } };
  });
  await act(async () => { await expect(ui.save()).rejects.toThrow("Session changed"); });
  ui.unmount();
  const fresh = mount(ui.count);
  expect(fresh.result.current.dirty).toBe(false);
  expect(fresh.slot).not.toBe(ui.slot);
  act(() => fresh.result.current.update(row("51"), "0"));
  send.mockResolvedValueOnce({ data: saved("51") });
  await act(async () => { await fresh.save(); });
  expect(send.mock.calls.map(([url]) => url)).toEqual([path, path + "/51?line=1"]);
  expect(send.mock.calls[1][1]?.body).not.toHaveProperty("scannedCodes", ["51"]);
  expect(Object.keys(JSON.parse(sessionStorage.getItem(ui.slot)!))).toHaveLength(51);
});

it.each([1, 2])("retries %i pre-upgrade checkpoints with their exact unversioned bodies and keys", async size => {
  const ui = sheet(size);
  ui.unmount();
  const drafts = JSON.parse(sessionStorage.getItem(ui.slot)!);
  const expected = [];
  for (const [index, { id }] of ui.count.items.entries()) {
    const input = { revision: 0, stockVersion: 1, scannedCodes: [id], countedQuantity: 0 };
    const { key } = await reserveDocument(path + "/" + id + "?line=1", input, "PATCH");
    drafts[id] = { ...drafts[id], reviewVersion: 0, pending: { key, index } };
    expected.push({ itemId: id, key, input });
  }
  sessionStorage.setItem(ui.slot, JSON.stringify(drafts));
  const retry = mount(ui.count);
  send.mockResolvedValueOnce({ data: size === 1 ? saved("1") : { items: [saved("1"), saved("2")], stopped: null } });
  await act(async () => { await retry.save(); });
  const options = send.mock.calls[0][1];
  if (size === 1) {
    expect(options?.headers).toEqual({ "Idempotency-Key": expected[0].key });
    expect(options?.body).toEqual(expected[0].input);
  } else expect(linesOf(options?.body)).toEqual(expected);
  expect(sessionStorage.length).toBe(0);
});
