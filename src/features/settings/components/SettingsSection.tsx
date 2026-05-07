import type { ReactNode } from "react";

export function SettingsSection({
  title,
  description,
  children,
  actions,
  eyebrow,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <section className="surface-panel overflow-hidden">
      <header className="flex flex-row items-start justify-between gap-4 border-b bg-muted/30 px-6 py-4">
        <div className="space-y-1 min-w-0">
          {eyebrow ? <div className="section-label">{eyebrow}</div> : null}
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </header>
      <div className="p-6">{children}</div>
    </section>
  );
}

