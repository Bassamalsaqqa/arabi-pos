import { afterEach, expect, it, vi } from "vitest";
import { withCheckoutLock } from "@/services/tenderLock";
import { cashReturnKey, pendingKey, ticketScope } from "@/services/ticketStorage";

const register = ticketScope("shop", "cashier", "till");
const pending = pendingKey(register);
const handback = cashReturnKey(ticketScope("shop", "cashier"), "ticket");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each([
  ["checkout", "handback"],
  ["handback", "checkout"],
  ["handback", "handback"],
] as const)("serializes %s against a concurrent %s without Web Locks", async (first, second) => {
  expect(navigator.locks).toBeUndefined();
  const admitted: string[] = [];
  const claim = (action: string, interrupt?: () => void) => withCheckoutLock(register, () => {
    if (localStorage.getItem(pending) || localStorage.getItem(handback)) return;
    // Another tab runs between the final check and the write, before any storage event.
    interrupt?.();
    localStorage.setItem(action === "checkout" ? pending : handback, "ticket");
    admitted.push(action);
  });
  let peer: Promise<void> | undefined;
  await claim(first, () => { peer = claim(second); });
  expect(peer).toBeDefined();
  await peer;
  expect(admitted).toEqual([first]);
  expect(localStorage.length).toBe(1);
});

it("preserves the Web Locks register key and refuses to bypass missing shared storage", async () => {
  const request = vi.fn((_name: string, enter: () => void) => enter());
  vi.stubGlobal("navigator", { locks: { request } });
  const claim = vi.fn();
  await withCheckoutLock(register, claim);
  expect(request).toHaveBeenCalledWith(pending, expect.any(Function));
  vi.stubGlobal("indexedDB", undefined);
  await expect(withCheckoutLock(register, claim)).rejects.toThrow();
  expect(claim).toHaveBeenCalledOnce();
});

it("refuses admission without shared storage and permits a fresh attempt after recovery", async () => {
  const claim = vi.fn();
  vi.stubGlobal("indexedDB", undefined);
  await expect(withCheckoutLock(register, claim)).rejects.toThrow();
  expect(claim).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  await withCheckoutLock(register, claim);
  expect(claim).toHaveBeenCalledOnce();
});

it("releases admission if a journal write fails", async () => {
  await expect(withCheckoutLock(register, () => { throw new Error("quota"); })).rejects.toThrow("quota");
  const retry = vi.fn();
  await withCheckoutLock(register, retry);
  expect(retry).toHaveBeenCalledOnce();
});

it("cannot admit a late open after reporting a storage timeout", async () => {
  vi.useFakeTimers();
  const claim = vi.fn();
  const close = vi.fn();
  const transaction = vi.fn();
  const opening = { result: { close, transaction }, onsuccess: () => {} };
  vi.stubGlobal("indexedDB", { open: () => opening });
  const attempt = withCheckoutLock(register, claim);
  vi.runAllTimers();
  await expect(attempt).rejects.toThrow();
  opening.onsuccess();
  expect(close).toHaveBeenCalledOnce();
  expect(transaction).not.toHaveBeenCalled();
  expect(claim).not.toHaveBeenCalled();
});

it("allows a peer to inspect a pending journal while the network reply is delayed", async () => {
  let resume!: () => void;
  const reply = new Promise<void>(resolve => { resume = resolve; });
  let posted!: () => void;
  const sent = new Promise<void>(resolve => { posted = resolve; });
  const sale = withCheckoutLock(register, () => {
    localStorage.setItem(pending, "ticket");
    return () => { posted(); return reply; };
  });
  await sent;
  try {
    await withCheckoutLock(register, () => {
      expect(localStorage.getItem(pending)).toBe("ticket");
    });
  } finally {
    resume();
    await sale;
  }
});

it.each(["handback", "checkout"] as const)("a Web Locks tab cannot interrupt a fallback %s claim", async first => {
  const admitted: string[] = [];
  let peer!: Promise<void>;
  await withCheckoutLock(register, () => {
    // The fallback tab has just read both journals. Interrupt its write with a
    // different browsing context that exposes native Web Locks.
    vi.stubGlobal("navigator", { locks: { request: (_key: string, enter: () => void) => enter() } });
    peer = withCheckoutLock(register, () => {
      if (localStorage.getItem(pending) || localStorage.getItem(handback)) return;
      admitted.push("peer");
    });
    localStorage.setItem(first === "checkout" ? pending : handback, "ticket");
    admitted.push(first);
  });
  await peer;
  expect(admitted).toEqual([first]);
});

it.each(["fallback", "mixed"])("a rejected %s retry cannot clear a sale before the original settles", async mode => {
  let release!: () => void;
  const response = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const sent = new Promise<void>(resolve => { started = resolve; });
  const sale = withCheckoutLock(register, () => {
    localStorage.setItem(pending, "ticket");
    return () => { started(); return response; };
  });
  await sent;
  if (mode === "mixed") {
    vi.stubGlobal("navigator", { locks: { request: (_key: string, enter: () => void) => enter() } });
  }
  const rejectRetry = vi.fn(() => { localStorage.removeItem(pending); });
  try {
    await expect(withCheckoutLock(register, rejectRetry, "retry")).rejects.toThrow("Payment in progress");
    expect(rejectRetry).not.toHaveBeenCalled();
    expect(localStorage.getItem(pending)).toBe("ticket");
  } finally {
    release();
    await sale;
  }
  // An uncertain reply leaves the journal and permits a fresh, explicit retry.
  await withCheckoutLock(register, rejectRetry, "retry");
  expect(rejectRetry).toHaveBeenCalledOnce();
  expect(localStorage.getItem(pending)).toBeNull();
});

it("admits one concurrent retry per register and releases it after a lost response", async () => {
  const other = ticketScope("shop", "cashier", "other");
  let release!: () => void;
  const response = new Promise<void>(resolve => { release = resolve; });
  const post = vi.fn(async () => {
    await response;
    throw new Error("Lost response");
  });
  // Both tabs start recovery from the same journal, with no active sender.
  await withCheckoutLock(register, () => { localStorage.setItem(pending, "ticket"); });
  const first = withCheckoutLock(register, () => post, "retry");
  const second = withCheckoutLock(register, () => post, "retry");
  try {
    await expect(Promise.race([first, second])).rejects.toThrow("Payment in progress");
    await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
    const independent = vi.fn();
    await withCheckoutLock(other, independent, "retry");
    expect(independent).toHaveBeenCalledOnce();
  } finally {
    release();
    await Promise.allSettled([first, second]);
  }
  expect(localStorage.getItem(pending)).toBe("ticket");
  const recover = vi.fn();
  await withCheckoutLock(register, recover, "retry");
  expect(recover).toHaveBeenCalledOnce();
});
