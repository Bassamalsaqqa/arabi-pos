import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StatusPillTone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "neutral"
  | "primary";

interface StatusPillProps {
  tone: StatusPillTone;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}

const toneClass: Record<StatusPillTone, string> = {
  success: "status-pill-success",
  warning: "status-pill-warning",
  danger: "status-pill-danger",
  info: "status-pill-info",
  neutral: "status-pill-neutral",
  primary: "status-pill-primary",
};

export function StatusPill({ tone, children, icon, className }: StatusPillProps) {
  return (
    <span className={cn("status-pill", toneClass[tone], className)}>
      {icon ? <span className="inline-flex shrink-0 [&>svg]:h-3 [&>svg]:w-3">{icon}</span> : null}
      <span>{children}</span>
    </span>
  );
}
