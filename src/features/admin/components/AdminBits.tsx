import type { ReactNode } from "react";
import {
  Building2,
  GitBranch,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Repeat,
  CalendarPlus,
  XCircle,
  FileText,
  CheckCircle2,
  Ban,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { PlatformAuditAction } from "@/types";

/** Round avatar with brand gradient, initials computed from a name. */
export function TenantAvatar({
  name,
  size = "md",
  className,
}: {
  name?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const initials = (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "?";
  const dim = size === "sm" ? "h-7 w-7 text-[10px]" : size === "lg" ? "h-12 w-12 text-base" : "h-9 w-9 text-xs";
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-xl font-bold text-primary-foreground shrink-0 shadow-sm",
        dim,
        className,
      )}
      style={{ background: "var(--gradient-primary)" }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

/** Branded page hero used at the top of each admin page. */
export function AdminPageHeader({
  eyebrow,
  title,
  subtitle,
  icon,
  actions,
  stats,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  stats?: ReactNode;
}) {
  return (
    <div
      className="relative overflow-hidden rounded-2xl border bg-card shadow-sm mb-6"
      style={{ backgroundImage: "var(--gradient-canvas)" }}
    >
      <div className="absolute inset-y-0 end-0 w-1/3 pointer-events-none opacity-60" style={{ background: "radial-gradient(closest-side, hsl(var(--primary) / 0.18), transparent 70%)" }} />
      <div className="relative p-5 sm:p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-4 min-w-0">
          {icon ? (
            <div
              className="h-12 w-12 rounded-2xl flex items-center justify-center text-primary-foreground shrink-0 shadow"
              style={{ background: "var(--gradient-primary)" }}
            >
              {icon}
            </div>
          ) : null}
          <div className="min-w-0">
            {eyebrow ? (
              <div className="text-[11px] font-semibold uppercase tracking-wider text-primary/80">{eyebrow}</div>
            ) : null}
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle ? <p className="text-sm text-muted-foreground mt-1">{subtitle}</p> : null}
          </div>
        </div>
        {actions ? <div className="flex items-center gap-2 flex-wrap">{actions}</div> : null}
      </div>
      {stats ? <div className="relative border-t bg-background/50 px-5 sm:px-6 py-3">{stats}</div> : null}
    </div>
  );
}

/** Compact KPI used inside the AdminPageHeader stats slot or as a row. */
export function MicroStat({
  label,
  value,
  hint,
  tone = "default",
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "success" | "warning" | "info" | "danger";
  icon?: ReactNode;
}) {
  const dot: Record<string, string> = {
    default: "bg-primary",
    success: "bg-[hsl(var(--success))]",
    warning: "bg-[hsl(var(--warning))]",
    info: "bg-[hsl(var(--info))]",
    danger: "bg-[hsl(var(--destructive))]",
  };
  return (
    <div className="flex items-center gap-3 min-w-0">
      <span className={cn("h-2 w-2 rounded-full shrink-0", dot[tone])} />
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">{label}</div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-base sm:text-lg font-bold num leading-tight">{value}</span>
          {hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
        </div>
      </div>
      {icon ? <span className="ms-auto text-muted-foreground">{icon}</span> : null}
    </div>
  );
}

const ACTION_ICON: Record<PlatformAuditAction, LucideIcon> = {
  "tenant.created": Building2,
  "branch.created": GitBranch,
  "tenant.suspended": PauseCircle,
  "tenant.activated": PlayCircle,
  "plan.changed": Repeat,
  "subscription.extended": CalendarPlus,
  "subscription.paused": PauseCircle,
  "subscription.resumed": PlayCircle,
  "subscription.cancelled": XCircle,
  "invoice.created": FileText,
  "invoice.paid": CheckCircle2,
  "invoice.voided": Ban,
  "impersonation.demo": UserCog,
};

const ACTION_TONE: Record<PlatformAuditAction, string> = {
  "tenant.created": "bg-[hsl(var(--success-soft))] text-[hsl(var(--success))]",
  "branch.created": "bg-[hsl(var(--info-soft))] text-[hsl(var(--info))]",
  "tenant.suspended": "bg-[hsl(var(--destructive-soft))] text-[hsl(var(--destructive))]",
  "tenant.activated": "bg-[hsl(var(--success-soft))] text-[hsl(var(--success))]",
  "plan.changed": "bg-primary-soft text-primary",
  "subscription.extended": "bg-[hsl(var(--info-soft))] text-[hsl(var(--info))]",
  "subscription.paused": "bg-[hsl(var(--warning-soft))] text-[hsl(28_60%_30%)]",
  "subscription.resumed": "bg-[hsl(var(--success-soft))] text-[hsl(var(--success))]",
  "subscription.cancelled": "bg-[hsl(var(--destructive-soft))] text-[hsl(var(--destructive))]",
  "invoice.created": "bg-accent-soft text-accent",
  "invoice.paid": "bg-[hsl(var(--success-soft))] text-[hsl(var(--success))]",
  "invoice.voided": "bg-muted text-muted-foreground",
  "impersonation.demo": "bg-primary-soft text-primary",
};

export function ActionGlyph({ action, size = "md" }: { action: PlatformAuditAction; size?: "sm" | "md" }) {
  const Icon = ACTION_ICON[action] ?? RefreshCw;
  const tone = ACTION_TONE[action];
  const dim = size === "sm" ? "h-7 w-7 [&>svg]:h-3.5 [&>svg]:w-3.5" : "h-9 w-9 [&>svg]:h-4 [&>svg]:w-4";
  return (
    <span className={cn("inline-flex items-center justify-center rounded-xl shrink-0", dim, tone)}>
      <Icon />
    </span>
  );
}
