import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useCurrency, useStore } from "@/app/StoreProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLedger } from "@/hooks/useLedger";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { formatMoney, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CollectionReturn, CollectionReturnDecision } from "@/types";

export function PendingReturns({ claims }: { claims: CollectionReturn[] }) {
  const { t } = useI18n();
  const [id, select] = useState<string>();
  const selected = claims.find(c => c.id === id);
  return <section className="mb-4 divide-y rounded-xl border border-warning/60 bg-card px-4">
    <h2 className="py-3 font-bold">{t("collection.title")} · {claims.length}</h2>
    {claims.map(claim => <div key={claim.id} className="flex flex-wrap items-center gap-3 py-3">
      <Details claim={claim} />
      <Button variant="outline" onClick={() => select(claim.id)}>
        {t("collection.review")}<span className="sr-only"> {claim.number}</span>
      </Button>
    </div>)}
    {selected && <Review key={selected.id} claim={selected} onClose={() => select(undefined)} />}
  </section>;
}

function Details({ claim }: { claim: CollectionReturn }) {
  const { t, locale } = useI18n();
  const currency = useCurrency();
  const zone = useStore().store?.settings?.localization.timezone;
  return <div className="min-w-0 flex-1 basis-60 space-y-1 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-baseline justify-between gap-1 font-semibold">
      <bdi>{claim.customer}</bdi>
      <span>{t(`expenses.method.${claim.method}`)} · <bdi className="num">{formatMoney(claim.amount, claim.currency ?? currency, locale)}</bdi></span>
    </div>
    <div className="text-sm"><bdi>{claim.number}</bdi> · <bdi>{claim.operator}</bdi>{claim.register && <> · <bdi>{claim.register}</bdi></>}</div>
    <span className="text-sm text-muted-foreground"><ReceiptDateTime iso={claim.reservedAt} timeZone={zone} /></span>
  </div>;
}

function Review({ claim, onClose }: { claim: CollectionReturn; onClose: () => void }) {
  const { t } = useI18n();
  const { refresh, explain } = useLedger();
  const offline = useNetworkStatus().status === "offline";
  const [decision, decide] = useState<CollectionReturnDecision["decision"]>();
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [stopped, stop] = useState(false);
  const [verified, verify] = useState(false);
  const card = decision === "returned" && claim.method === "card";
  const save = useMutation({
    networkMode: "always", gcTime: 0,
    mutationFn: () => {
      if (!decision || !stopped || !verified || !reason.trim() || offline) throw new Error("return/pending");
      return api.customerDebts.resolveReturn(claim.id, {
        decision, stopped, verified, reason: reason.trim(),
        ...(card && { terminalConfirmed: true, terminalReference: reference.trim() || undefined }),
      });
    },
    onSuccess: () => {
      toast.success(t(decision === "returned" ? "collection.recorded" : "collection.released"));
      onClose();
    },
    onSettled: () => { void refresh(); },
  });
  return <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
    <DialogContent className="max-w-md gap-3 [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>{t("collection.review")}</DialogTitle>
        <DialogDescription>{t("collection.noRepeat")}</DialogDescription>
      </DialogHeader>
      <div className="rounded-lg bg-muted p-3">
        <Details claim={claim} />
        <p className="mt-1 text-sm">{claim.reason}</p>
      </div>
      <fieldset className="grid min-w-0 gap-2 text-sm" disabled={save.isPending}>
        <legend className="font-semibold">{t("collection.outcome")}</legend>
        <div className="flex flex-wrap gap-x-4">
          {(["cancelled", "returned"] as const).map(value => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="radio" name="outcome" className="size-5 accent-primary" checked={decision === value}
                onChange={() => { decide(value); verify(false); setReference(""); }} />
              {t(`collection.${value}`)}
            </label>
          ))}
        </div>
        <label className="space-y-1 font-medium">{t("drawer.reviewNote")}
          <Textarea rows={2} maxLength={500} required value={reason} onChange={e => setReason(e.target.value)} />
        </label>
        {card && <label className="space-y-1 font-medium">{t("ledger.referenceTerminal")} ({t("common.optional")})
          <Input maxLength={100} value={reference} onChange={e => { setReference(e.target.value); verify(false); }} />
        </label>}
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={stopped} onChange={e => stop(e.target.checked)} />
          {t("collection.stopped")}
        </label>
        {decision && <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={verified} onChange={e => verify(e.target.checked)} />
          {t(decision === "returned" ? "collection.verified" : "collection.unpaid")}
        </label>}
      </fieldset>
      {(offline || save.error) && <p role="alert" className="text-sm text-destructive">{offline ? t("network.offline") : explain(save.error)}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={onClose}>{t("common.close")}</Button>
        <Button disabled={!decision || !stopped || !verified || !reason.trim() || offline || save.isPending} onClick={() => save.mutate()}>
          {t(save.isPending ? "common.loading" : "drawer.reviewSave")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
