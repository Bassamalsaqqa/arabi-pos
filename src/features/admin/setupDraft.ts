import { createContext } from "react";
import type { BillingInterval, BranchInput } from "@/types/platform";

export interface SetupDraft {
  form: { name: string; nameAr: string; ownerName: string; ownerEmail: string; ownerUsername: string; city: string };
  branch: BranchInput;
  suffix: string;
  custom?: string;
  trial: boolean;
  interval: BillingInterval;
}

export const SetupDraftContext = createContext<{
  draft?: SetupDraft;
  keep: (draft?: SetupDraft) => void;
} | null>(null);
