import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

interface ReportRowProps {
  label: ReactNode;
  value: string | null;
  to?: string;
  emphasis?: boolean;
  direction?: "ltr" | "auto";
  leading?: ReactNode;
  actionLabel?: string;
  valueTone?: "default" | "negative" | "positive";
}

export function ReportRow({
  label,
  value,
  to,
  emphasis,
  direction,
  leading,
  actionLabel,
  valueTone = "default",
}: ReportRowProps) {
  const content = (
    <>
      {leading && <span className="shrink-0">{leading}</span>}
      <span className="min-w-0 flex-1 basis-32">{label}</span>
      {value != null && (
        <span
          className={cn(
            "ms-auto flex min-w-0 shrink-0 items-center gap-2 font-bold",
            valueTone === "negative" && "text-destructive",
            valueTone === "positive" && "text-success",
          )}
        >
          <bdi dir={direction ?? "ltr"} className={cn("num", direction !== "auto" && "money")}>
            {value}
          </bdi>
        </span>
      )}
      {to && actionLabel && (
        <span className="shrink-0 rounded-lg bg-muted px-2.5 py-1 text-sm font-semibold text-foreground">
          {actionLabel}
        </span>
      )}
    </>
  );

  const layout = cn(
    "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 [overflow-wrap:anywhere]",
    to &&
      "group -mx-2 rounded-xl px-2 transition-colors duration-150 hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
  );

  return (
    <li className={emphasis ? "text-lg font-bold" : undefined}>
      {to ? (
        <Link to={to} className={layout}>
          {content}
        </Link>
      ) : (
        <div className={layout}>{content}</div>
      )}
    </li>
  );
}
