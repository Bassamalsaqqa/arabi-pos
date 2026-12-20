import type { ApprovalAction, ApprovalGrant, ApprovalOperation, AuthSession, CustomerDebt, Order, PinUser, Register, SettlementInput } from "@/types";
import { authTokens } from "@/services/authTokens";
import { postDocument } from "@/services/documentPost";
import { apiRequest } from "@/services/http";

export const remoteStaffAccessApi = {
  listRegisters: () => apiRequest<Register[]>("registers", { auth: "merchant" }),
  createRegister: (input: { name: string; code: string }) =>
    postDocument<Register>("registers", input),
  updateRegister: (id: string, patch: Partial<Pick<Register, "name" | "code" | "active">>) =>
    postDocument<Register>("registers/" + id, patch, undefined, "PATCH"),
  selectRegister: (registerId: string, claim?: { heldOrderId: string; heldClaimKey?: string }) =>
    apiRequest<Register>("registers/select", { method: "POST", body: { registerId, ...claim }, auth: "merchant" }),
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
  settle: (input: SettlementInput) =>
    apiRequest<Order | CustomerDebt>("staff/settlements", { method: "POST", body: input, auth: "merchant" }),
  approve: (approverUserId: string, pin: string, action: ApprovalAction, operation: ApprovalOperation) =>
    apiRequest<ApprovalGrant>("staff/approvals", {
      method: "POST", body: { approverUserId, pin, action, operation }, auth: "merchant",
    }),
};
