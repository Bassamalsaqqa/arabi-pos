import { afterEach, describe, expect, it, vi } from "vitest";
import { remoteAdminApi } from "@/services/api/admin.remote";
import { authTokens } from "@/services/authTokens";
import * as http from "@/services/http";

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe("platform sessions", () => {
  it.each([401, 403])("a delayed %s from a previous session keeps the replacement signed in", async status => {
    let reject!: (cause: unknown) => void;
    vi.spyOn(http, "apiRequest").mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    authTokens.set("admin", "123|old-session");
    const previous = remoteAdminApi.current();
    authTokens.set("admin", "124|new-session");
    reject(new http.ApiError(status, "unauthenticated", "expired"));
    expect(await previous).toBeNull();
    expect(authTokens.get("admin")).toBe("124|new-session");
  });
});
