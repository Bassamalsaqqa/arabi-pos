import { createContext } from "react";
import type { BillingInterval, BranchInput } from "@/types/platform";

export interface SetupDraft {
  form: { name: string; nameAr: string; ownerName: string; ownerEmail: string; ownerUsername: string; city: string };
  branch: BranchInput;
  suffix: string;
  custom?: string;
  trial?: boolean;
  practice: boolean;
  sourceId?: string;
  interval: BillingInterval;
}

export const AdminPlansContext = createContext<{
  canManagePlans: boolean;
  operatorName?: string;
  deny: () => void;
  draft?: SetupDraft;
  keep: (draft?: SetupDraft) => void;
} | null>(null);
