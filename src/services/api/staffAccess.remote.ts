import type { ApprovalAction, ApprovalGrant, AuthSession, PinUser, Register } from "@/types";
import { authTokens } from "@/services/authTokens";
import { apiRequest } from "@/services/http";

export const remoteStaffAccessApi = {
  listRegisters: () => apiRequest<Register[]>("registers", { auth: "merchant" }),
  createRegister: (input: { name: string; code: string }) =>
    apiRequest<Register>("registers", { method: "POST", body: input, auth: "merchant" }),
  updateRegister: (id: string, patch: Partial<Pick<Register, "name" | "code" | "active">>) =>
    apiRequest<Register>(`registers/${id}`, { method: "PATCH", body: patch, auth: "merchant" }),
  selectRegister: (registerId: string) =>
    apiRequest<Register>("registers/select", { method: "POST", body: { registerId }, auth: "merchant" }),
  listPinUsers: () => apiRequest<PinUser[]>("staff/pin-users", { auth: "merchant" }),
  switchUser: async (userId: string, pin: string) => {
    const previous = authTokens.get("merchant");
    const session = await apiRequest<AuthSession & { token: string }>("staff/switch", {
      method: "POST", body: { userId, pin }, auth: "merchant",
    });
    if (!session.token || authTokens.get("merchant") !== previous || session.user.id !== userId) throw new Error("Staff session changed");
    authTokens.set("merchant", session.token);
    const { token: _token, ...result } = session;
    return result;
  },
  approve: (approverUserId: string, pin: string, action: ApprovalAction) =>
    apiRequest<ApprovalGrant>("staff/approvals", {
      method: "POST", body: { approverUserId, pin, action }, auth: "merchant",
    }),
};
