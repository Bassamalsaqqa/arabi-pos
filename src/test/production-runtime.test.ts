import { afterEach, describe, expect, it } from "vitest";
import { getApiReachability, remoteWritesAllowed, reportApiReachability } from "@/services/networkStatus";
import { scopedPreferenceKey, setPreferenceScope } from "@/services/preferences";
import type { AuthSession } from "@/types";

afterEach(() => {
  reportApiReachability("checking");
  setPreferenceScope(null);
});

describe("production runtime guards", () => {
  it("blocks remote writes when the API is known offline", () => {
    reportApiReachability("offline");
    expect(getApiReachability()).toBe("offline");
    expect(remoteWritesAllowed()).toBe(false);
  });

  it("namespaces preferences by tenant, store, and user", () => {
    setPreferenceScope({
      tenant: { id: "tenant-a" },
      selectedStore: { id: "store-a" },
      user: { id: "user-a" },
    } as AuthSession);
    expect(scopedPreferenceKey("pos.heldCarts")).toBe("pos.heldCarts:tenant-a:store-a:user-a");
    setPreferenceScope({
      tenant: { id: "tenant-a" },
      selectedStore: { id: "store-b" },
      user: { id: "user-a" },
    } as AuthSession);
    expect(scopedPreferenceKey("pos.heldCarts")).toBe("pos.heldCarts:tenant-a:store-b:user-a");
  });
});
