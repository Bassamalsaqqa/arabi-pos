import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  actions?: ReactNode;
  divider?: boolean;
}

export function PageHeader({ title, subtitle, eyebrow, actions, divider = true }: PageHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-5",
        divider && "pb-4 border-b border-border/70",
      )}
    >
      <div className="min-w-0">
        {eyebrow ? <div className="section-label mb-1">{eyebrow}</div> : null}
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle ? <p className="text-sm text-muted-foreground mt-1">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2 flex-wrap">{actions}</div> : null}
    </div>
  );
}

export function PageContainer({ children }: { children: ReactNode }) {
  return <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto w-full animate-fade-in">{children}</div>;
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
    warning: "bg-[hsl(var(--warning-soft))] text-[hsl(28_60%_30%)]",
    info: "bg-[hsl(var(--info-soft))] text-[hsl(var(--info))]",
    destructive: "bg-[hsl(var(--destructive-soft))] text-[hsl(var(--destructive))]",
  };
  return (
    <div className="stat-tile">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground font-medium">{label}</div>
        {icon ? <div className={`h-9 w-9 rounded-xl flex items-center justify-center ${toneCls[tone]}`}>{icon}</div> : null}
      </div>
      <div className="text-2xl sm:text-3xl font-bold num">{value}</div>
      {hint ? <div className="text-xs text-muted-foreground">{hint}</div> : null}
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
    <div className="surface-panel p-10 text-center">
      {icon ? (
        <div className="mx-auto h-12 w-12 rounded-2xl surface-soft flex items-center justify-center mb-3 text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <div className="text-base font-semibold">{title}</div>
      {hint ? <div className="text-sm text-muted-foreground mt-1">{hint}</div> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function FilterBar({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="surface-panel p-3 mb-4 flex flex-col lg:flex-row gap-2 lg:items-center">
      {label ? <span className="section-label hidden lg:inline-flex me-2">{label}</span> : null}
      {children}
    </div>
  );
}
