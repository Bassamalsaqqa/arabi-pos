import { afterEach, expect, it, vi } from "vitest";
import { staffError } from "@/features/users/staff";
import { ApiError } from "@/services/http";
import { SESSION_KEYS } from "@/services/session";
import { roleReason } from "@/utils/roleReason";

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

it("normalizes bilingual role reasons and localizes field errors", () => {
  expect(roleReason("  تغطية\u202e  الوردية\nالمسائية  ")).toBe("تغطية الوردية المسائية");
  expect(roleReason("Shift cover")).toBe("Shift cover");
  for (const text of ["", "  ", "١٢٣!", "a.b", "x".repeat(501)]) expect(roleReason(text)).toBeUndefined();
  expect(staffError(new ApiError(422, "validation_failed", "", { reason: ["Invalid reason"] }))).toBe("team.roleReasonHint");
});

it("changes only the selected mock branch and keeps the reason out of the profile", async () => {
  const { storeApi } = await import("@/services/api/store");
  const { authApi } = await import("@/services/api/auth");
  const { adminApi } = await import("@/services/api/admin");
  const { users, stores } = await import("@/services/api/mockData");
  const first = stores.find(s => stores.some(other => other.id !== s.id && s.tenantId === other.tenantId))!;
  const second = stores.find(s => s.id !== first.id && s.tenantId === first.tenantId)!;
  const shared = { tenantId: first.tenantId, storeId: first.id, storeIds: [first.id, second.id], active: true, createdAt: new Date().toISOString() };
  users.push({ ...shared, id: "role-owner", name: "Owner", username: "role-owner", role: "owner" },
    { ...shared, id: "role-member", name: "Member", username: "role-member", role: "cashier" });
  localStorage.setItem(SESSION_KEYS.store, first.id);
  localStorage.setItem(SESSION_KEYS.user, "role-member");
  const patch = { role: "manager", reason: "Cover evening shift" } as const;
  expect(() => storeApi.updateUser("role-member", patch)).toThrow("Owner required");
  localStorage.setItem(SESSION_KEYS.user, "role-owner");
  expect(() => storeApi.updateUser("role-member", { role: "manager", reason: "..." })).toThrow("Reason required");
  const renamed = await storeApi.updateUser("role-member", { role: "cashier", name: "Evening", reason: "Ignored" });
  expect(renamed).not.toHaveProperty("reason");
  const promoted = await storeApi.updateUser("role-member", patch);
  expect(promoted.role).toBe("manager");
  expect(promoted).not.toHaveProperty("reason");
  const company = await adminApi.company(first.tenantId!);
  expect(company.users.find(u => u.id === promoted.id)?.rolesByStore).toEqual({ [first.id]: "manager", [second.id]: "cashier" });
  localStorage.setItem(SESSION_KEYS.user, promoted.id);
  expect((await authApi.current())?.user.role).toBe("manager");
  expect((await authApi.selectStore(second.id)).user.role).toBe("cashier");
});
