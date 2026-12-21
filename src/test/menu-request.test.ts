// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("../../menu/src/menuApi", () => ({
  menuApi: { get },
  MenuUnavailable: class extends Error {},
}));

const menu = { categories: [] };
const originalUrl = location.href;
// Cross a task boundary so all promise handlers run, including before the first mount.
const nextTurn = () => new Promise<void>(resolve => window.setTimeout(resolve, 0));

function holdGet() {
  let finish!: () => void;
  get.mockReturnValue(new Promise(resolve => { finish = () => resolve(menu); }));
  return finish;
}

beforeEach(() => {
  vi.resetModules();
  get.mockReset();
  history.replaceState(null, "", "/cafe?table=12");
});

afterEach(() => history.replaceState(null, "", originalUrl));

it("delivers a failure that preceded mount and fetches a fresh menu on retry", async () => {
  get.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue(menu);
  const { subscribeMenu } = await import("../../menu/src/menuRequest");
  await nextTurn();
  expect(get).toHaveBeenCalledWith("cafe", expect.any(AbortSignal));

  const receive = vi.fn();
  const unsubscribe = subscribeMenu(receive);
  await nextTurn();
  expect(receive.mock.calls).toEqual([["offline"]]);
  expect(get).toHaveBeenCalledTimes(1);

  unsubscribe?.();
  subscribeMenu(receive);
  await nextTurn();
  expect(get).toHaveBeenCalledTimes(2);
  expect(receive.mock.calls).toEqual([["offline"], [menu]]);
});

it("shares one in-flight GET across StrictMode cleanup and immediate resubscription", async () => {
  const finish = holdGet();
  const { subscribeMenu } = await import("../../menu/src/menuRequest");
  const first = vi.fn();
  const second = vi.fn();
  subscribeMenu(first)?.();
  subscribeMenu(second);
  await nextTurn();
  expect(get).toHaveBeenCalledTimes(1);
  expect(get.mock.calls[0][1].aborted).toBe(false);

  finish();
  await nextTurn();
  expect(first).not.toHaveBeenCalled();
  expect(second.mock.calls).toEqual([[menu]]);
});

it("aborts on final unmount and ignores a response that arrives anyway", async () => {
  const finish = holdGet();
  const { subscribeMenu } = await import("../../menu/src/menuRequest");
  const receive = vi.fn();
  subscribeMenu(receive)?.();
  await nextTurn();
  expect(get.mock.calls[0][1].aborted).toBe(true);

  finish();
  await nextTurn();
  expect(receive).not.toHaveBeenCalled();
});
