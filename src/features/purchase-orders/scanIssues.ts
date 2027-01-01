import { useCallback, useRef, useState, type SetStateAction } from "react";
import { codeKey } from "@/utils/resolveScan";

export const reasons = ["unknown", "ambiguous", "changed", "outside", "full", "invalid", "pack", "inactive", "untracked", "limit"] as const;
export type Reason = typeof reasons[number];
export type ScanMode = "each" | "enter" | "one";
export type ScanIssue = { code: string; reason: Reason; count: number; mode: ScanMode };
type WithIssues = { issues?: ScanIssue[] };

export function rejected<T extends WithIssues>(draft: T, code: string, reason: Reason, mode: ScanMode): T {
  const issues = draft.issues ?? [];
  const group = issues.find(i => codeKey(i.code) === codeKey(code) && i.reason === reason && i.mode === mode);
  return { ...draft, issues: [{ code, reason, mode, count: (group?.count ?? 0) + 1 }, ...issues.filter(i => i !== group)] };
}

export function resolveIssue<T extends WithIssues>(draft: T, issue: ScanIssue, all = false): T {
  return { ...draft, issues: draft.issues?.flatMap(i => i !== issue ? [i]
    : all || i.count === 1 ? [] : [{ ...i, count: i.count - 1 }]) };
}

// Every scan must see the preceding event, even in one React batch. The camera
// also needs the actual outcome synchronously, outside a React state updater.
export function useScanDraft<T extends WithIssues>(init: () => T) {
  const [draft, render] = useState(init);
  const current = useRef(draft);
  const update = useCallback((action: SetStateAction<T>, retry?: ScanIssue) => {
    const before = current.current;
    const next = typeof action === "function" ? action(before) : action;
    const failure = next.issues !== before.issues ? next.issues?.[0]?.reason : undefined;
    // Failed corrections must not replace the original code or count it twice.
    if (retry && !before.issues?.includes(retry)) return "changed";
    if (retry && failure) return failure;
    current.current = retry ? resolveIssue(next, retry) : next;
    render(current.current);
    return failure;
  }, []);
  return [draft, update] as const;
}

export function outcome(reason: Reason | undefined, measured: boolean, mode: ScanMode):
  "ambiguous" | "excess" | "rejected" | "measurement" | "recognized" | "accepted" {
  if (reason) return reason === "ambiguous" ? "ambiguous" : reason === "full" || reason === "limit" ? "excess" : "rejected";
  return measured ? "measurement" : mode === "enter" ? "recognized" : "accepted";
}
