import { expect, it, vi } from "vitest";
import { cashSessionsApi } from "@/services/api/cashSessions";
import { remoteCashSessionsApi } from "@/services/api/cashSessions.remote";
import { cashSessions, STORE_ID, stores, users } from "@/services/api/mockData";
import { SESSION_KEYS } from "@/services/session";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", async importOriginal => ({
  ...await importOriginal<typeof import("@/services/http")>(), apiRequest: request,
}));

it("opts in only for pages, passes cancellation and rejects a legacy array from an older backend", async () => {
  const signal = new AbortController().signal;
  request.mockResolvedValueOnce({ rows: [], nextCursor: null }).mockResolvedValue([]);
  await remoteCashSessionsApi.eventPage("shift", true, "last", signal);
  expect(request).toHaveBeenCalledWith("cash-sessions/shift/events?page=1&manual=1&cursor=last",
    { auth: "merchant", cache: "no-store", signal });
  await expect(remoteCashSessionsApi.eventPage("shift", false)).rejects.toThrow("session/invalid-page");
  expect(request.mock.calls[1][0]).toBe("cash-sessions/shift/events?page=1");
  expect(await remoteCashSessionsApi.events("shift")).toEqual([]);
  expect(request.mock.calls[2][0]).toBe("cash-sessions/shift/events");
});

it("uses the same tie-breaker in demo mode and limits cashier access to manual pages", async () => {
  const id = "paged-demo";
  const owner = users.find(user => user.storeId === STORE_ID && user.role === "owner")!;
  const cashier = users.find(user => user.storeId === STORE_ID && user.role === "cashier")!;
  const previous = localStorage.getItem(SESSION_KEYS.user);
  const settings = stores.find(store => store.id === STORE_ID)!.settings!.cashControl;
  const blind = settings.blindClose;
  cashSessions.push({ id, storeId: STORE_ID, status: "open", openingFloat: 10,
    openedByUserId: owner.id, openedAt: "2020-10-04T07:00:00Z" });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2020-10-04T08:00:00Z"));
  try {
    localStorage.setItem(SESSION_KEYS.user, owner.id);
    settings.blindClose = true;
    await expect(cashSessionsApi.eventPage(id, false)).rejects.toThrow("session/blind");
    settings.blindClose = false;
    const movements = await Promise.all(Array.from({ length: 26 }, (_, i) =>
      cashSessionsApi.addEvent(id, { type: "pay_out", amount: 1, reasonCode: String(i) })));
    const first = await cashSessionsApi.eventPage(id, false);
    const last = await cashSessionsApi.eventPage(id, false, first.nextCursor!);
    expect(first.rows).toHaveLength(25);
    expect(last.nextCursor).toBeNull();
    expect(last.rows.map(row => row.type)).toEqual(["pay_out", "opening_float"]);
    expect([...first.rows, last.rows[0]].map(row => row.id)).toEqual(movements.map(row => row.id).sort((a, b) => b.localeCompare(a)));
    localStorage.setItem(SESSION_KEYS.user, cashier.id);
    await expect(cashSessionsApi.eventPage(id, false)).rejects.toThrow("Access denied");
    const manual = await cashSessionsApi.eventPage(id, true, first.nextCursor!);
    expect(manual.rows).toEqual([last.rows[0]]);
    await expect(cashSessionsApi.eventPage(id, true, last.rows[1].id)).rejects.toThrow("session/invalid-cursor");
  } finally {
    vi.useRealTimers();
    settings.blindClose = blind;
    cashSessions.pop();
    if (previous === null) localStorage.removeItem(SESSION_KEYS.user);
    else localStorage.setItem(SESSION_KEYS.user, previous);
  }
});
