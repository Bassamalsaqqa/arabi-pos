import type { ReactNode } from "react";

export function SettingsSection({
  title,
  description,
  children,
  actions,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="surface-panel min-w-0 space-y-4 p-4 sm:p-6 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_16rem] space-y-1">
          <h2 className="text-lg font-semibold">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="min-w-0">{actions}</div> : null}
      </header>
      <div>{children}</div>
    </section>
  );
}

