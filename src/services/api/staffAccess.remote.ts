import type { ApprovalAction, ApprovalGrant, ApprovalOperation, AuthSession, CustomerDebt, Order, PinUser, Register, SettlementInput, SettlementOperation } from "@/types";
import type { CashierPayment, ConfirmCashierPayment, PaymentReview, SaleReviewStatus } from "@/types/ownerSettlement";
import { authTokens } from "@/services/authTokens";
import { postDocument } from "@/services/documentPost";
import { apiRequest } from "@/services/http";

export const remoteStaffAccessApi = {
  listRegisters: () => apiRequest<Register[]>("registers", { auth: "merchant", cache: "no-store" }),
  createRegister: (input: { name: string; code: string }) =>
    postDocument<Register>("registers", input),
  updateRegister: (id: string, patch: Partial<Pick<Register, "name" | "code" | "active">>) =>
    postDocument<Register>("registers/" + id, patch, undefined, "PATCH"),
  selectRegister: (registerId: string, claim?: { heldOrderId: string; heldClaimKey?: string }) =>
    apiRequest<Register>("registers/select", { method: "POST", body: { registerId, ...claim }, auth: "merchant" }),
  listPinUsers: () => apiRequest<PinUser[]>("staff/pin-users", { auth: "merchant", cache: "no-store" }),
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
  requestPaymentReview: (operation: SettlementOperation, inspection?: string) =>
    apiRequest<PaymentReview>("staff/settlements/review", { method: "POST", body: { operation, inspection }, auth: "merchant" }),
  resumeSaleReview: async (operation: SettlementOperation) => {
    const result = await apiRequest<SaleReviewStatus>("staff/settlements/resume", {
      method: "POST", body: { operation }, auth: "merchant", cache: "no-store",
    });
    if (result?.state === "none" || result?.state === "unavailable") return result;
    if ((result?.state === "waiting" || result?.state === "approved")
      && result.review?.reviewId && /^[0-9]{8}$/.test(result.review.reference)) return result;
    throw new Error("Invalid sale review status");
  },
  findCashierPayment: (reference: string) =>
    apiRequest<CashierPayment>("staff/settlements/lookup", { method: "POST", body: { reference }, auth: "merchant" }),
  confirmCashierPayment: (input: ConfirmCashierPayment) =>
    apiRequest<{ confirmed: true }>("staff/settlements/confirm", { method: "POST", body: input, auth: "merchant" }),
  settleReviewed: (operation: SettlementOperation, review: PaymentReview) =>
    apiRequest<Order | CustomerDebt>("staff/settlements", { method: "POST", body: { operation, review }, auth: "merchant" }),
  settle: (input: SettlementInput) =>
    apiRequest<Order | CustomerDebt>("staff/settlements", { method: "POST", body: input, auth: "merchant" }),
  approve: (approverUserId: string, pin: string, action: ApprovalAction, operation: ApprovalOperation) =>
    apiRequest<ApprovalGrant>("staff/approvals", {
      method: "POST", body: { approverUserId, pin, action, operation }, auth: "merchant",
    }),
};
