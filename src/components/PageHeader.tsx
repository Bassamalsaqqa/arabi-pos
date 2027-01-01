import { StitchBorder } from "@/components/StitchBorder";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  divider?: boolean;
}

export function PageHeader({ title, subtitle, actions, divider = false }: PageHeaderProps) {
  return (
    <div
      className={cn(
        "page-heading mb-4 flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:mb-6",
        divider && "pb-4 border-b border-border/70",
      )}
    >
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h1 className="text-2xl font-bold leading-snug sm:text-[1.75rem]">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-prose text-base text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function PageContainer({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full min-w-0 max-w-[1600px] p-4 sm:p-6 lg:p-8", className)}>{children}</div>;
}

interface StatTileProps {
  label: string;
  value: string;
  hint?: string;
  icon?: ReactNode;
  tone?: "default" | "success" | "warning" | "info" | "destructive" | "primary";
}

export function StatTile({ label, value, hint, icon, tone = "default" }: StatTileProps) {
  const toneCls: Record<string, string> = {
    default: "bg-primary-soft text-primary",
    primary: "bg-primary-soft text-primary",
    success: "bg-[hsl(var(--success-soft))] text-[hsl(var(--success))]",
    warning: "bg-[hsl(var(--warning-soft))] text-warning",
    info: "bg-[hsl(var(--info-soft))] text-[hsl(var(--info))]",
    destructive: "bg-[hsl(var(--destructive-soft))] text-[hsl(var(--destructive))]",
  };
  return (
    <div className="stat-tile">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground font-medium">{label}</div>
        {icon ? <div className={`h-9 w-9 rounded-xl flex items-center justify-center ${toneCls[tone]}`}>{icon}</div> : null}
      </div>
      <div className="num text-2xl font-bold [overflow-wrap:anywhere] sm:text-3xl">{value}</div>
      {hint ? <div className="text-sm text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
  icon,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-1 justify-items-center gap-2 px-4 py-8 text-center [overflow-wrap:anywhere] sm:py-10">
      {icon ? <div aria-hidden className="text-muted-foreground">{icon}</div> : <StitchBorder />}
      <div className="text-lg font-semibold">{title}</div>
      {hint ? <div className="max-w-prose text-muted-foreground">{hint}</div> : null}
      {action ? <div className="mt-2 flex max-w-full flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export function FilterBar({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="mb-4 flex min-w-0 flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
      {label ? <span className="section-label hidden lg:inline-flex me-2">{label}</span> : null}
      {children}
    </div>
  );
}
