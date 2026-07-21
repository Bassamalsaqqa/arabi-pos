import { useState } from "react";
import { Info, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { StatusPill } from "@/components/StatusPill";
import { runtimeConfig } from "@/config/env";

const ITEMS: TranslationKey[] = [
  "demo.item.reset",
  "demo.item.payments",
  "demo.item.barcode",
  "demo.item.recipe",
  "demo.item.admin",
];

export function DemoLimitationsCard() {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState(false);
  if (!runtimeConfig.isDemo || dismissed) return null;
  return (
    <div className="surface-soft p-4 mb-4 flex items-start gap-3">
      <div className="h-9 w-9 rounded-xl bg-[hsl(var(--info-soft))] text-[hsl(var(--info))] flex items-center justify-center shrink-0">
        <Info className="h-5 w-5" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <StatusPill tone="info">{t("demo.title")}</StatusPill>
        </div>
        <ul className="mt-2 grid sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground list-disc ps-4">
          {ITEMS.map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ul>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 shrink-0"
        aria-label={t("demo.dismiss")}
        onClick={() => setDismissed(true)}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
