import { RotateCcw } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";

export function QueryState({ query }: { query: { isError: boolean; refetch: () => Promise<unknown> } }) {
  const { t } = useI18n();
  return query.isError ? (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4" role="alert">
      <span>{t("common.loadError")}</span>
      <Button variant="outline" onClick={() => void query.refetch()}><RotateCcw />{t("common.retry")}</Button>
    </div>
  ) : (
    <div className="flex min-h-20 items-center gap-3 px-2 text-muted-foreground" role="status">
      <span aria-hidden className="size-4 rounded-full border-2 border-muted-foreground border-t-transparent motion-safe:animate-spin" />
      {t("common.loading")}
    </div>
  );
}
