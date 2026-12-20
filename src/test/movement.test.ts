import { beforeEach, expect, it, vi } from "vitest";
import { deviceTickets } from "@/services/deviceTickets";
import { reportApiReachability } from "@/services/networkStatus";
import { ApiError } from "@/services/http";
import { recordMovement, savedMovement, signedMovement } from "@/services/drawerMovement";
import { ticketScope, unresolvedCount, unsettledTicket } from "@/services/ticketStorage";

vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));

const scope = ticketScope("shop", "staff", "till");
const movement = { type: "safe_drop" as const, amount: 8, reasonCode: "bag", reasonNote: "private", approvalToken: "private" };
const write = (post: (key: string) => Promise<string>, cashier = "staff") =>
  recordMovement("shop", cashier, "till", "shift", movement, post);

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

it("keeps an uncertain movement, isolates branches and never stores a PIN or free text", async () => {
  const send = vi.fn(async (_key: string) => { throw new ApiError(502, "gateway", "no answer"); });
  await expect(write(send)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  const key = send.mock.calls[0][0];
  sessionStorage.clear();
  expect(savedMovement("shop")?.identity).toMatchObject({ key, kind: "movement", movementType: "safe_drop", movementAmount: -8,
    cashierId: "staff", registerId: "till", cashSessionId: "shift" });
  expect(JSON.stringify(localStorage)).not.toMatch(/private|bag/);
  expect(unsettledTicket(scope)).toBe(true);
  expect(unresolvedCount("shop")).toBe(1);
  expect(unresolvedCount("neighbour")).toBe(0);
  expect(savedMovement("neighbour")).toBeNull();
  const [review] = deviceTickets("shop");
  expect(review.tenders()).toEqual([{ method: "cash", amount: -8 }]);
  await expect(write(send, "another")).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  review.finish("confirmed");
  expect(unresolvedCount("shop")).toBe(0);
  await expect(write(send)).rejects.toThrow();
  expect(() => review.finish("confirmed")).toThrow();
  expect(savedMovement("shop")?.identity.key).not.toBe(key);
});

it("allows correction after a definite rejection and blocks two concurrent commands", async () => {
  await expect(write(async () => { throw new ApiError(422, "validation", "Wrong register"); })).rejects.toThrow();
  expect(unsettledTicket(scope)).toBe(false);
  let finish!: (value: string) => void;
  const first = write(() => new Promise<string>(done => { finish = done; }));
  const next = vi.fn(async () => "duplicate");
  await expect(write(next)).rejects.toThrow();
  expect(next).not.toHaveBeenCalled();
  finish("accepted");
  await expect(first).resolves.toEqual("accepted");
  expect(savedMovement("shop")).toBeNull();
});

it("signs safe drops, paid out cash, and both directions of a correction", () => {
  expect(signedMovement(movement)).toBe(-8);
  expect(signedMovement({ ...movement, type: "pay_out" })).toBe(-8);
  expect(signedMovement({ ...movement, type: "correction", direction: "out" })).toBe(-8);
  expect(signedMovement({ ...movement, type: "correction", direction: "in" })).toBe(8);
  expect(signedMovement({ ...movement, type: "pay_in" })).toBe(8);
});

it("never creates a pending movement when the network is known offline", async () => {
  reportApiReachability("offline");
  const send = vi.fn(async () => { throw new Error("should not send"); });
  try {
    await expect(write(send)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(savedMovement("shop")).toBeNull();
  } finally { reportApiReachability("online"); }
});

it("tells the posting tab to close its draft when another tab resolves the movement first", async () => {
  let reject!: () => void;
  const first = write(() => new Promise<string>((_done, fail) => {
    reject = () => fail(new ApiError(0, "API_UNAVAILABLE", "lost reply"));
  }));
  savedMovement("shop")!.finish("event");
  reject();
  await expect(first).rejects.toThrow("movement/reviewed");
  expect(savedMovement("shop")).toBeNull();
});
