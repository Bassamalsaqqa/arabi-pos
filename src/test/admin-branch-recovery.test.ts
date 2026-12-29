import { afterEach, expect, it, vi } from "vitest";
import { remoteAdminApi as admin } from "@/services/api/admin.remote";
import { authTokens } from "@/services/authTokens";
import * as http from "@/services/http";

const bakery = { name: "Bakery", preset: "bakery", phone: "123", address: "نابلس" } as const;
const branch = { id: "store", tenantId: "company", name: bakery.name, phone: bakery.phone, address: bakery.address };
const keyedBranch = { ...branch, id: "01jct9xsyy8hk7es8mtj8pndpk", currency: "ILS" };
const send = () => vi.spyOn(http, "apiRequest");

async function identify(post: ReturnType<typeof send>, actor: string, session: number) {
  authTokens.set("admin", session + "|private-test-session");
  post.mockResolvedValueOnce({ id: actor });
  await admin.current();
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

it("reserves only branch fields before sending and blocks another command until the original administrator resolves it", async () => {
  const post = send();
  await identify(post, "first", 1);
  post.mockClear().mockImplementationOnce(async () => {
    expect(admin.pendingTenantStore("company")).toEqual({ key: expect.any(String), body: bakery });
    throw new Error("lost reply");
  });
  const input = { ...bakery, ownerPassword: "never-persist", ownerEmail: "private@example.test" };
  await expect(admin.createTenantStore("company", input)).rejects.toThrow("lost reply");
  const key = new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  expect(key).toBeTruthy();
  expect(post.mock.calls[0][1]?.body).toEqual(bakery);
  expect(JSON.stringify(localStorage)).not.toMatch(/never-persist|private@example|private-test-session/);
  await expect(admin.createTenantStore("company", { ...bakery, name: "Bakery " })).rejects.toThrow();
  expect(admin.pendingTenantStore("other")).toBeNull();
  await expect(admin.createTenantStore("other", bakery, key)).rejects.toThrow();
  expect(post).toHaveBeenCalledTimes(1);
  authTokens.set("admin", "2|new-test-session");
  expect(admin.pendingTenantStore("company")).toBe("unavailable");
  await expect(admin.createTenantStore("company", bakery, key)).rejects.toThrow();
  await identify(post, "second", 2);
  expect(admin.pendingTenantStore("company")).toBeNull();
  await expect(admin.createTenantStore("company", bakery, key)).rejects.toThrow();
  expect(post).toHaveBeenCalledTimes(2);
  await identify(post, "first", 3);
  expect(admin.pendingTenantStore("company")).toEqual({ key, body: bakery });
  post.mockResolvedValue(branch);
  await admin.createTenantStore("company", { name: "Bakery " }, key);
  expect(post).toHaveBeenLastCalledWith("admin/tenants/company/stores", expect.objectContaining({
    auth: "admin", body: bakery, headers: { "Idempotency-Key": key },
  }));
  expect(admin.pendingTenantStore("company")).toBeNull();
  await expect(admin.createTenantStore("company", bakery, key)).rejects.toThrow();
  await admin.createTenantStore("company", bakery);
  expect(new Headers(post.mock.lastCall?.[1]?.headers).get("Idempotency-Key")).not.toBe(key);
});

it("confirms an edited branch only with the original creation key and retries the exact saved body", async () => {
  const post = send();
  await identify(post, "first", 1);
  post.mockClear().mockRejectedValueOnce(new Error("lost reply"));
  await expect(admin.createTenantStore("company", bakery)).rejects.toThrow("lost reply");
  const key = new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  const edited = {
    ...keyedBranch, name: "New bakery", nameAr: "مخبز",
    address: "جنين", phone: "456", businessType: "Cafe",
  };
  const retry = () => admin.createTenantStore("company", { name: "Changed draft", preset: "market" }, key);
  post.mockResolvedValueOnce({ ...edited, creationKey: key });
  await expect(retry()).resolves.toEqual(edited);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(admin.pendingTenantStore("company")).toBeNull();
});

it("retains an uncertain branch on a mismatched receipt, malformed store or unverified edit", async () => {
  const post = send();
  await identify(post, "first", 1);
  post.mockClear().mockRejectedValueOnce(new Error("lost reply"));
  await expect(admin.createTenantStore("company", bakery)).rejects.toThrow("lost reply");
  const key = new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  const receipt = { ...keyedBranch, creationKey: key };
  for (const reply of [
    null, { ...branch, phone: "changed" }, { ...receipt, creationKey: "another-key" }, { ...receipt, creationKey: null },
    { ...receipt, tenantId: "other" }, { ...receipt, id: 1 }, { ...receipt, id: " " }, { ...receipt, id: "invalid" },
    { ...receipt, name: "" }, { ...receipt, address: {} }, { ...receipt, currency: null },
  ]) {
    post.mockResolvedValueOnce(reply);
    await expect(admin.createTenantStore("company", bakery, key)).rejects.toThrow("Unconfirmed branch");
    expect(admin.pendingTenantStore("company")).toEqual({ key, body: bakery });
  }
});

it.each(["owner", "preset"])("keeps ambiguous failures but releases a branch after definitive %s rejection", async field => {
  const post = send();
  await identify(post, "first", 1);
  const rejection = (field: string) => new http.ApiError(422, "validation_failed", "Rejected", { [field]: ["Changed"] });
  post.mockClear().mockRejectedValueOnce(new Error("lost"))
    .mockRejectedValueOnce(new http.ApiError(403, "forbidden", "Forbidden"))
    .mockRejectedValueOnce(rejection("idempotencyKey"))
    .mockResolvedValueOnce({ ...branch, tenantId: "wrong" })
    .mockRejectedValueOnce(rejection(field));
  await expect(admin.createTenantStore("company", bakery)).rejects.toThrow("lost");
  const key = new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  const retry = () => admin.createTenantStore("company", bakery, key);
  for (let i = 0; i < 3; i++) {
    await expect(retry()).rejects.toThrow();
    expect(admin.pendingTenantStore("company")).toEqual({ key, body: bakery });
  }
  await expect(retry()).rejects.toThrow("Rejected");
  expect(admin.pendingTenantStore("company")).toBeNull();
});

it("refuses to send when the command cannot be stored or the prior record is unreadable", async () => {
  const post = send();
  await identify(post, "first", 1);
  post.mockClear();
  const store = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  await expect(admin.createTenantStore("company", bakery)).rejects.toThrow();
  const slot = store.mock.calls[0][0];
  store.mockRestore();
  localStorage.setItem(slot, "{");
  expect(admin.pendingTenantStore("company")).toBe("unavailable");
  await expect(admin.createTenantStore("company", bakery)).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  expect(localStorage.getItem(slot)).toBe("{");
});
