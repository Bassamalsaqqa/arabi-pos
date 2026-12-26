import type { ApprovalAction, ApprovalGrant, ApprovalOperation, AuthSession, CustomerDebt, Order, PinUser, Register, SettlementInput, SettlementOperation } from "@/types";
import type { CashierPayment, ConfirmCashierPayment, PaymentReview, SaleReviewStatus } from "@/types/ownerSettlement";
import { users } from "./mockData";
import { branchRole, getCurrentStoreId, ok, SESSION_KEYS, uid } from "./_utils";
import { assignHeldClaim } from "./heldOrders";
import { authApi } from "./auth";

const registers: Register[] = [{
  id: "register_mock_1", storeId: "store_1", name: "Main register",
  code: "POS-1", active: true,
}];

export function matchesMockRegister(expected: string | null) {
  const branch = registers.filter(row => row.storeId === getCurrentStoreId());
  if (!branch.length) return expected === null;
  const selected = JSON.parse(sessionStorage.getItem("pos.mock.register") ?? "null") as Register | null;
  return selected?.id === expected && branch.some(row => row.active && row.id === expected);
}

export const staffAccessApi = {
  listRegisters: () => ok(registers.filter((item) => item.storeId === getCurrentStoreId()).map((item) => ({ ...item }))),
  createRegister: (input: { name: string; code: string }) => {
    if (registers.some(r => r.storeId === getCurrentStoreId() && r.code === input.code.toUpperCase())) throw new Error("Duplicate register");
    const register: Register = {
      id: uid("register"), storeId: getCurrentStoreId(),
      name: input.name, code: input.code.toUpperCase(), active: true,
    };
    registers.push(register);
    return ok({ ...register });
  },
  updateRegister: (id: string, patch: Partial<Pick<Register, "name" | "code" | "active">>) => {
    const register = registers.find((item) => item.id === id && item.storeId === getCurrentStoreId());
    if (!register) throw new Error("Register not found");
    if (registers.some(r => r.storeId === getCurrentStoreId() && r.id !== id && r.code === patch.code)) throw new Error("Duplicate register");
    Object.assign(register, patch);
    if (!register.active && JSON.parse(sessionStorage.getItem("pos.mock.register") ?? "null")?.id === id) sessionStorage.removeItem("pos.mock.register");
    return ok({ ...register });
  },
  selectRegister: (registerId: string, claim?: { heldOrderId: string; heldClaimKey?: string }) => {
    const register = registers.find((item) => item.id === registerId && item.storeId === getCurrentStoreId() && item.active);
    if (!register) throw new Error("Register not found");
    if (claim) assignHeldClaim(claim.heldOrderId, claim.heldClaimKey, register);
    sessionStorage.setItem("pos.mock.register", JSON.stringify(register));
    return ok({ ...register });
  },
  listPinUsers: () => ok<PinUser[]>(users.filter((user) =>
    user.active && (user.storeIds ?? [user.storeId]).includes(getCurrentStoreId()),
  ).map(user => ({ id: user.id, name: user.name, username: user.username, role: branchRole(user) }))),
  switchUser: async (userId: string, pin: string) => {
    if (!/^[0-9]{4,6}$/.test(pin)) throw new Error("The staff PIN is invalid");
    localStorage.setItem(SESSION_KEYS.user, userId);
    return authApi.current() as Promise<AuthSession>;
  },
  requestPaymentReview: async (_operation: SettlementOperation): Promise<PaymentReview> => {
    throw new Error("Supervised settlement requires the local API.");
  },
  resumeSaleReview: async (_operation: SettlementOperation): Promise<SaleReviewStatus> => ({ state: "none" }),
  findCashierPayment: async (_reference: string): Promise<CashierPayment> => {
    throw new Error("Supervised settlement requires the local API.");
  },
  confirmCashierPayment: async (_input: ConfirmCashierPayment): Promise<{ confirmed: true }> => {
    throw new Error("Supervised settlement requires the local API.");
  },
  settleReviewed: async (_operation: SettlementOperation, _review: PaymentReview): Promise<Order | CustomerDebt> => {
    throw new Error("Supervised settlement requires the local API.");
  },
  settle: async (_input: SettlementInput): Promise<Order | CustomerDebt> => {
    throw new Error("Supervised settlement requires the local API.");
  },
  approve: async (approverUserId: string, pin: string, action: ApprovalAction, _operation: ApprovalOperation) => {
    const approver = users.find((user) => user.id === approverUserId && user.active
      && (user.storeIds ?? [user.storeId]).includes(getCurrentStoreId()) && ["owner", "manager"].includes(branchRole(user)));
    if (!approver || !/^[0-9]{4,6}$/.test(pin)) throw new Error("Manager approval credentials are invalid");
    return ok<ApprovalGrant>({
      token: uid("approval"), action, approvedByUserId: approver.id,
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
  },
};
