import { afterEach, expect, it, vi } from "vitest";
import { remoteAuthApi } from "@/services/api/auth.remote";
import { authTokens } from "@/services/authTokens";
import { apiRequest } from "@/services/http";

vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote", apiBaseUrl: "/api/v1" } }));

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

// The old branch is closed on the server before the response reaches the browser.
function select() {
  authTokens.set("merchant", "before");
  let respond!: (response: Response) => void;
  const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { respond = resolve; }))
    .mockImplementation(() => Promise.resolve(Response.json({}, { status: 401 })));
  vi.stubGlobal("fetch", fetch);
  const selection = remoteAuthApi.selectStore("b");
  const complete = () => respond(Response.json({ data: { selectedStore: { id: "b" }, token: "after" } }));
  return { selection, complete, respond, fetch };
}

it("keeps a branch selection through a late focus read without replaying the earlier request", async () => {
  const { selection, complete, fetch } = select();
  const current = remoteAuthApi.current();
  const products = expect(apiRequest("products", { auth: "merchant" })).rejects.toMatchObject({ status: 401 });
  await new Promise(resolve => setTimeout(resolve, 0));
  complete();
  await expect(selection).resolves.toMatchObject({ selectedStore: { id: "b" } });
  await products;
  await expect(current).resolves.toBeNull();
  expect(authTokens.get("merchant")).toBe("after");
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("expires the old session on a rejected selection and a failed focus read", async () => {
  const { selection, respond } = select();
  const current = remoteAuthApi.current();
  respond(Response.json({}, { status: 422 }));
  await expect(selection).rejects.toMatchObject({ status: 422 });
  await expect(current).resolves.toBeNull();
  expect(authTokens.get("merchant")).toBeNull();
});

it("does not reinstate a signed out merchant", async () => {
  const { selection, complete } = select();
  authTokens.clear("merchant");
  complete();
  await expect(selection).rejects.toThrow("Branch session changed");
  expect(authTokens.get("merchant")).toBeNull();
});
