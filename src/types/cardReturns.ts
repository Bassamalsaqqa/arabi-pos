import type { PaymentMethod, ReturnReasonCode } from "./index";

export interface CardDestination {
  paymentId: string;
  amountCents: number;
  terminalReference?: string | null;
}

export interface CardReturnClaim {
  replayed?: boolean;
  id: string;
  kind: "refund" | "void";
  orderId: string;
  number: string;
  operator: string;
  cashSessionId: string;
  registerId: string | null;
  register?: string | null;
  reservedAt: string;
  currency: string;
  reason?: string | null;
  reasonCode?: ReturnReasonCode | null;
  payments: { method: PaymentMethod; amountCents: number }[];
  cashCents: number;
  cardCents: number;
  cardDestinations?: CardDestination[];
}

export interface TerminalReturn {
  paymentId: string;
  amountCents: number;
  terminalConfirmed: true;
  terminalReference?: string;
}

export type CardReturnDecision = {
  reason: string;
  stopped: true;
  verified: true;
} & (
  | { decision: "cancelled"; cardCents: 0; cashCents: 0; terminalConfirmed?: never; terminalReference?: never; terminalReturns?: never }
  | ({ decision: "returned"; cardCents: number; cashCents: number; terminalConfirmed: true } & (
    | { terminalReference?: string; terminalReturns?: never }
    | { terminalReference?: never; terminalReturns: TerminalReturn[] }
  ))
);
