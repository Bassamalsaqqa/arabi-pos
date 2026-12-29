import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { savedMovement } from "@/services/drawerMovement";
import { manualLabels } from "../movements";

export function MovementRecovery({ storeId, cashierId, register, supervisor, review, refresh }: {
  storeId: string; cashierId?: string; register?: string; supervisor: boolean; review: () => void; refresh: () => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const check = useMutation({
    mutationFn: async () => {
      const current = savedMovement(storeId);
      if (!current) throw new Error("Movement changed");
      if (network.status === "offline") await network.retry();
      const match = await api.cashSessions.inspectTicket(current.identity);
      if (match.status === "active" || match.status === "held") throw new Error("Unexpected movement");
      if (match.resolutionId) {
        current.finish(match.resolutionId);
        toast.success(t(match.status === "posted" ? "drawer.moveFound" : "drawer.moveReconciled"));
        refresh();
      }
      return match.status;
    },
  });
  let pending;
  try { pending = savedMovement(storeId); }
  catch { return <p role="alert" className="mb-4 text-destructive">{t("pos.storageFailed")}</p>; }
  if (!pending) return null;
  const { identity } = pending;
  const canCheck = supervisor || (identity.cashierId === cashierId && identity.registerId === (register ?? null));
  return <div className="mb-4 space-y-3 rounded-2xl bg-[hsl(var(--arabi-honey))] p-4 text-[hsl(var(--arabi-warn))]">
    {!canCheck ? <p role="alert">{t("drawer.moveOther")}</p> : <>
      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
        <span>{t(manualLabels[identity.movementType])}</span>
        <bdi dir="ltr" className="num text-2xl">{money(identity.movementAmount)}</bdi>
      </div>
      <p role="alert">{t(check.isError ? "drawer.moveError" : check.data === "unposted" ? "drawer.moveMissing" : "drawer.moveWait")}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant={check.data === "unposted" && supervisor ? "outline" : "default"} disabled={check.isPending}
          onClick={() => check.mutate()}>{t(check.isPending ? "common.loading" : "drawer.checkMove")}</Button>
        {supervisor && check.data === "unposted" && <Button onClick={review}>{t("drawer.reviewMove")}</Button>}
      </div>
    </>}
  </div>;
}
