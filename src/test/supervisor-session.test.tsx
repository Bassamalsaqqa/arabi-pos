import * as React from "react";
import { webcrypto } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { authTokens } from "@/services/authTokens";
import { postDocument } from "@/services/documentPost";

const network = vi.hoisted(() => ({ status: "offline", retry: vi.fn() }));
const recheck = vi.hoisted(() => vi.fn());
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote", apiBaseUrl: "/api" } }));
vi.mock("@/services/api", async () => ({ api: { staffAccess: (await import("@/services/api/staffAccess.remote")).remoteStaffAccessApi } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: { id: "A", role: "cashier" }, requireSessionCheck: recheck }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => network }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", request);
  authTokens.set("merchant", "login-A");
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each(["discount", "settlement"])("keeps %s credentials and results with the initiating login", async kind => {
  const settle = kind === "settlement";
  const applied = vi.fn();
  const operation = { path: "customers/buyer/payments", idempotencyKey: "saved", body: { amount: 8 } };
  const dialog = settle
    ? <ManagerApprovalDialog action="settle" summary="Collected" operation={operation} onClose={vi.fn()} onSettled={applied} />
    : <ManagerApprovalDialog action="pos.discount" summary="Discount" operation={{ path: "orders", body: {} }} onClose={vi.fn()} onApproved={applied} />;
  async function open() {
    request.mockResolvedValueOnce(Response.json({ data: [{ id: "manager", name: "Layla", username: "layla", role: "manager" }] }));
    const view = render(<QueryClientProvider client={new QueryClient()}>{dialog}</QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText("staff.pin"), { target: { value: "٤٢٣١" } });
    if (settle) {
      fireEvent.change(screen.getByLabelText("access.reason"), { target: { value: "Verified" } });
      fireEvent.click(screen.getByRole("checkbox"));
    }
    request.mockClear();
    return view;
  }
  const submit = () => act(async () => { fireEvent.click(screen.getByText(settle ? "access.record" : "approval.authorize")); });
  const abandoned = await open();
  network.retry.mockImplementationOnce(async () => abandoned.unmount());
  await submit();
  expect(request).not.toHaveBeenCalled();
  expect(recheck).not.toHaveBeenCalled();
  network.retry.mockClear();

  const old = await open();
  network.retry.mockImplementationOnce(async () => authTokens.set("merchant", "login-B"));
  await submit();
  expect(network.retry).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  expect(applied).not.toHaveBeenCalled();
  old.unmount();

  const result = settle ? { id: "receipt" } : { token: "grant" };
  authTokens.set("merchant", "new-login-A");
  const next = await open();
  request.mockImplementationOnce(async () => {
    authTokens.set("merchant", "login-B");
    return Response.json({ data: result });
  });
  await submit();
  expect(request).toHaveBeenCalledOnce();
  expect(new Headers(request.mock.calls[0][1].headers).get("Authorization")).toBe("Bearer new-login-A");
  expect(applied).not.toHaveBeenCalled();
  next.unmount();

  authTokens.set("merchant", "verified-login-A");
  await open();
  request.mockResolvedValueOnce(Response.json({ data: result }));
  await submit();
  expect(request).toHaveBeenCalledOnce();
  expect(applied).toHaveBeenCalledExactlyOnceWith(result);
});

it("never posts a supervisor decision under a new login while reserving its retry key", async () => {
  request.mockResolvedValue(Response.json({ data: { resolutionId: "resolved" } }));
  const pending = postDocument("cash-sessions/recoveries", { reason: "Matched" });
  authTokens.set("merchant", "new-login-A");
  await expect(pending).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it("preserves the original retry key after a late review response and retires it on verified retry", async () => {
  const save = () => postDocument("cash-sessions/recoveries", { reason: "Matched" });
  request.mockImplementationOnce(async () => {
    authTokens.set("merchant", "login-B");
    return Response.json({ data: { resolutionId: "resolved" } });
  });
  await expect(save()).rejects.toThrow("Session changed");
  const headers = () => new Headers(request.mock.lastCall![1].headers);
  const key = headers().get("Idempotency-Key");
  expect(key).toBeTruthy();
  expect(headers().get("Authorization")).toBe("Bearer login-A");
  authTokens.set("merchant", "new-login-A");
  request.mockResolvedValueOnce(Response.json({ data: { resolutionId: "resolved" } }));
  await expect(save()).resolves.toEqual({ resolutionId: "resolved" });
  expect(headers().get("Authorization")).toBe("Bearer new-login-A");
  expect(headers().get("Idempotency-Key")).toBe(key);
  expect(Object.keys(sessionStorage).filter(key => key.startsWith("pos.post."))).toEqual([]);
});
