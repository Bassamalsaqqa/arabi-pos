import type { CreateCashDrawerEventInput } from "@/types";

export type DrawerEventDraft = Omit<CreateCashDrawerEventInput, "idempotencyKey" | "approvalToken">;
export const manualLabels = { pay_in: "ledger.payIn", pay_out: "ledger.payOut", correction: "ledger.correction", safe_drop: "ledger.drop" } as const;
