import type { ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "./ui/button";

export function DocumentBar({ label, disabled, busy, error, onCancel, onConfirm, children }: {
  label: string; disabled: boolean; busy: boolean; error?: string; children?: ReactNode;
  onCancel: () => void; onConfirm: () => void;
}) {
  const { t } = useI18n();
  return <div className="sticky bottom-0 z-10 mt-4 max-h-[42dvh] overflow-y-auto border-t bg-background py-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))]">
    {error && <p role="alert" className="mb-2 text-sm font-medium text-destructive">{error}</p>}
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {children && <div className="flex min-w-0 flex-1 basis-60 flex-wrap items-center justify-between gap-2 sm:justify-start sm:gap-5">{children}</div>}
      <div className="ms-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
        <Button variant="outline" onClick={onCancel} disabled={busy}>{t("common.cancel")}</Button>
        <Button className="min-w-0 flex-1 whitespace-normal px-4 sm:flex-none sm:px-6" size="lg" disabled={disabled || busy} onClick={onConfirm}>
          {busy ? t("common.loading") : label}
        </Button>
      </div>
    </div>
  </div>;
}
