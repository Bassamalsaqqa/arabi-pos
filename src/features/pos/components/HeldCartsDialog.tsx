import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useMoney } from "@/hooks/useMoney";
import { catalogName, stockLabel } from "@/utils/catalog";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { HeldOrder } from "@/types";
import type { useHeldOrders } from "../hooks/useHeldOrders";

export function HeldCartsDialog({ claims }: { claims: ReturnType<typeof useHeldOrders> }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { restricted } = useAuth();
  const { store } = useStore();
  const date = (time: string) => formatDateTime(time, locale, store?.settings?.localization.timezone);
  const [confirm, setConfirm] = useState<HeldOrder>();
  const [reason, setReason] = useState("");
  const [unpaid, setUnpaid] = useState(false);
  const { held, pending } = claims;
  const tickets = held.data?.pages.flatMap(page => page.rows) ?? [];
  const disabled = pending || held.isFetching || held.isError;

  return (
    <Dialog open onOpenChange={open => { if (!pending) claims.setOpen(open); }}>
      <DialogContent className="max-w-[46rem] grid-rows-[auto_minmax(6rem,1fr)_auto]">
        <DialogHeader><DialogTitle>{t("pos.heldCarts")}</DialogTitle></DialogHeader>
        <div className="scroll-soft grid max-h-[65dvh] gap-3 overflow-y-auto">
          {held.isPending && <p role="status">{t("common.loading")}</p>}
          {held.isSuccess && !tickets.length && <p className="py-6 text-center text-muted-foreground">{t("pos.held.empty")}</p>}
          {tickets.map(ticket => (
            <article key={ticket.id} className="space-y-1 rounded-2xl bg-muted p-3 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-baseline justify-between gap-2 font-bold">
                <bdi>{ticket.ticketLabel}</bdi><bdi dir="ltr" className="num text-lg">{money(ticket.total)}</bdi>
              </div>
              <time className="text-sm text-muted-foreground" dateTime={ticket.heldAt}>{date(ticket.heldAt)}</time>
              <p>{ticket.items.map(i => stockLabel(catalogName(i, locale), i)).join(" · ")}</p>
              {ticket.note && <p dir="auto" className="text-sm text-muted-foreground">{ticket.note}</p>}
              {ticket.claim && <p className="text-sm font-medium">
                {t("pos.claim.inUse")} <bdi>{ticket.claim.operator}</bdi>
                {ticket.claim.register && <> · <bdi>{ticket.claim.register}</bdi></>} · {date(ticket.claim.claimedAt)}
              </p>}
              <div className="flex flex-wrap gap-2 pt-1">
                {!restricted && claims.canResume(ticket) && <Button className="flex-1" disabled={disabled}
                  onClick={() => claims.resume(ticket.id)}>{t("pos.resumeHeld")}</Button>}
                {(!ticket.claim || claims.canRecover) && <Button disabled={disabled} variant="outline"
                  aria-label={t(ticket.claim ? "pos.claim.recover" : "pos.held.cancel") + " " + ticket.ticketLabel}
                  onClick={() => { setReason(""); setUnpaid(false); setConfirm(ticket); }}>
                  {ticket.claim ? t("pos.claim.recover") : <><Trash2 />{t("pos.held.cancel")}</>}
                </Button>}
              </div>
            </article>
          ))}
          {held.hasNextPage && !held.isError &&
            <Button variant="outline" disabled={disabled} onClick={() => void held.fetchNextPage()}>{t("pos.claim.more")}</Button>}
          {held.isError && <div role="alert">{t("common.loadError")} <Button onClick={() => void held.refetch()}>{t("common.retry")}</Button></div>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => claims.setOpen(false)}>{t("common.close")}</Button>
        </DialogFooter>
        {confirm && <AlertDialog open onOpenChange={open => { if (!open) setConfirm(undefined); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t(confirm.claim ? "pos.claim.recover" : "pos.held.cancelConfirm")} <bdi>{confirm.ticketLabel}</bdi>
              </AlertDialogTitle>
              <AlertDialogDescription>{t(confirm.claim ? "pos.claim.confirm" : "pos.void.confirmHint")}</AlertDialogDescription>
            </AlertDialogHeader>
            {confirm.claim && <>
              <label>{t("pos.claim.reason")}
                <Input required value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <input className="size-5" type="checkbox" checked={unpaid} onChange={event => setUnpaid(event.target.checked)} />
                {t("pos.claim.unpaid")}
              </label>
            </>}
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
              <AlertDialogAction disabled={disabled || (!!confirm.claim && (!unpaid || !reason.trim()))} onClick={() => {
                if (confirm.claim) claims.recover(confirm.id, confirm.claim.id, reason);
                else claims.cancel(confirm.id);
              }}>
                {t(confirm.claim ? "pos.claim.recover" : "common.delete")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>}
      </DialogContent>
    </Dialog>
  );
}
