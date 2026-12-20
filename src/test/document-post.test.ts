import { webcrypto } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { postDocument } from "@/services/documentPost";
import { apiRequest } from "@/services/http";
import { setPreferenceScope } from "@/services/preferences";
import type { AuthSession } from "@/types";

vi.mock("@/services/http", () => ({ apiRequest: vi.fn() }));
const send = vi.mocked(apiRequest);
const payment = { amount: 12.45, note: "confidential", method: "card" };

describe("payment and expense retries", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("crypto", webcrypto);
    send.mockReset();
  });
  afterEach(() => {
    setPreferenceScope(null);
    vi.unstubAllGlobals();
  });

  it("joins double taps, remembers an interrupted POST and gives the next deposit a new key", async () => {
    send.mockRejectedValueOnce(new Error("lost response")).mockResolvedValue({ id: "CP-001" });
    const pay = () => postDocument("customers/a/payments", payment, "approval-secret");
    await expect(Promise.all([pay(), pay()])).rejects.toThrow("lost response");
    expect(send).toHaveBeenCalledTimes(1);
    const key = () => new Headers(send.mock.lastCall?.[1]?.headers).get("Idempotency-Key");
    const first = key();
    expect(first).toBeTruthy();
    expect(JSON.stringify(sessionStorage)).not.toMatch(/confidential|approval-secret|12\.45/);
    expect(send.mock.lastCall?.[1]?.body).toEqual(payment);
    await pay();
    expect(key()).toBe(first);
    await pay();
    expect(key()).not.toBe(first);
    expect(sessionStorage.length).toBe(0);
  });

  it("isolates an unfinished entry from another employee or amount", async () => {
    send.mockRejectedValue(new Error("connection interrupted"));
    const pay = (amount: number) => postDocument("cash-sessions/x/events", { amount });
    await expect(pay(3)).rejects.toThrow();
    await expect(pay(4)).rejects.toThrow();
    setPreferenceScope({ user: { id: "other" }, tenant: { id: "company" }, selectedStore: { id: "store" } } as AuthSession);
    await expect(pay(3)).rejects.toThrow();
    const keys = new Set(send.mock.calls.map(([, options]) => new Headers(options?.headers).get("Idempotency-Key")));
    expect(keys.size).toBe(3);
  });
});
