import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

interface ReportRowProps {
  label: ReactNode;
  value: string | null;
  to?: string;
  emphasis?: boolean;
  direction?: "ltr" | "auto";
}

export function ReportRow({ label, value, to, emphasis, direction }: ReportRowProps) {
  const content = <>
    <span className="min-w-0 flex-1 basis-32">{label}</span>
    {value != null && <span className="ms-auto flex min-w-0 items-center gap-2 font-semibold">
      <bdi dir={direction} className="num">{value}</bdi>
      {to && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />}
    </span>}
  </>;
  const layout = "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 py-2.5 [overflow-wrap:anywhere]";
  return <li className={emphasis ? "text-lg font-bold" : undefined}>
    {to ? <Link to={to} className={layout + " hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"}>{content}</Link>
      : <div className={layout}>{content}</div>}
  </li>;
}
