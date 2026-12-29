import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useStore } from "@/app/StoreProvider";
import { AmountInput } from "@/components/AmountInput";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { refundDestination } from "@/features/orders/refundPresentation";
import { ReturnOutcome } from "./ReturnOutcome";
import { useLedger } from "@/hooks/useLedger";
import { formatMoney, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CardReturnClaim, CardReturnDecision } from "@/types/cardReturns";
import { returnDestinations } from "@/utils/cardReturns";
import { readMoney } from "@/utils/numbers";

type Status = { unavailable: boolean; checking: boolean; retry: () => void };

export function PendingCardReturns({ claims, ...status }: Status & { claims: CardReturnClaim[] }) {
  const { t } = useI18n();
  const [id, select] = useState<string>();
  const selected = claims.find(c => c.id === id);
  return <section className="mb-4 divide-y rounded-2xl bg-card px-4 [overflow-wrap:anywhere]">
    <h2 className="-mx-4 rounded-t-2xl bg-[hsl(var(--arabi-honey))] px-4 py-3 text-lg font-bold text-[hsl(var(--arabi-warn))]">{t("cardReturn.title")} · {claims.length}</h2>
    {claims.map(claim => <div key={claim.id} className="flex flex-wrap items-center gap-3 py-3">
      <Details claim={claim} />
      <Button className="min-h-11" variant="outline" disabled={status.unavailable || status.checking} aria-label={t("collection.review") + " " + claim.number}
        onClick={() => select(claim.id)}>
        {t("collection.review")}
      </Button>
    </div>)}
    {selected && <Review key={JSON.stringify(selected)}
      claim={selected} {...status} onClose={() => select(undefined)} />}
  </section>;
}

function Details({ claim }: { claim: CardReturnClaim }) {
  const { t, locale } = useI18n();
  const zone = useStore().store?.settings?.localization.timezone;
  const register = claim.register || claim.registerId;
  return <div className="min-w-0 flex-1 basis-60 space-y-1 [overflow-wrap:anywhere]">
    <div className="font-bold">{t(claim.kind === "void" ? "orders.void" : "orders.return.mode.refund")} · <bdi dir="ltr">{claim.number}</bdi></div>
    <div className="flex flex-wrap gap-x-4 font-semibold">
      {claim.payments.map((p, i) => <span key={i}>
        {claim.kind === "refund" ? refundDestination[locale][p.method] : t(`receipt.method.${p.method}`)} <bdi dir="ltr" className="num text-lg">{formatMoney(p.amountCents / 100, claim.currency, locale)}</bdi>
      </span>)}
    </div>
    <div className="text-sm"><bdi>{claim.operator}</bdi>{register && <> · <bdi>{register}</bdi></>}</div>
    <div className="text-sm text-muted-foreground"><ReceiptDateTime iso={claim.reservedAt} timeZone={zone} /></div>
  </div>;
}

function ExactAmount({ label, expected, value, change }: {
  label: string; expected: number; value: string; change: (value: string) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const amount = readMoney(value);
  const mismatch = amount !== null && amount !== expected / 100;
  return <div className="min-w-0 space-y-1">
    <label className="mb-1 block font-medium" htmlFor={id}>{label}</label>
    <AmountInput id={id} required value={value} onValueChange={change} aria-invalid={mismatch}
      aria-describedby={mismatch ? id + "-error" : undefined} />
    {mismatch && <p id={id + "-error"} className="text-destructive">{t("cardReturn.mismatch")}</p>}
  </div>;
}

type Evidence = { amount: string; reference: string; confirmed: boolean };
const blank = (): Evidence => ({ amount: "", reference: "", confirmed: false });

function Review({ claim, onClose, unavailable, checking, retry }: Status & { claim: CardReturnClaim; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { refresh } = useLedger();
  const client = useQueryClient();
  const offline = useNetworkStatus().status === "offline";
  const cards = returnDestinations(claim);
  const [decision, decide] = useState<CardReturnDecision["decision"]>();
  const [proofs, setProofs] = useState<Evidence[]>([]);
  const [cash, setCash] = useState("");
  const [reason, setReason] = useState("");
  const [stopped, stop] = useState(false);
  const [verified, verify] = useState(false);
  const returned = decision === "returned";
  const exact = cards?.every((card, i) => proofs[i]?.confirmed && readMoney(proofs[i].amount) === card.amountCents / 100)
    && (!claim.cashCents || readMoney(cash) === claim.cashCents / 100);
  const ready = decision && stopped && verified && reason.trim() && !offline && !unavailable && !checking && (!returned || exact);
  const update = (index: number, patch: Partial<Evidence>) => {
    verify(false);
    setProofs(rows => rows.map((row, i) => i === index ? { ...row, confirmed: false, ...patch } : row));
  };

  const save = useMutation({
    networkMode: "always", gcTime: 0, retry: false,
    mutationFn: async () => {
      if (!ready || !decision || !verified || !stopped) throw new Error("card-return/pending");
      const base = { reason: reason.trim(), stopped, verified } as const;
      if (decision === "cancelled") {
        return api.cashSessions.resolveCardReturn(claim.id, { ...base, decision, cardCents: 0, cashCents: 0 });
      }
      if (!cards || !exact) throw new Error("card-return/pending");
      const amounts = { ...base, decision, cardCents: claim.cardCents, cashCents: claim.cashCents, terminalConfirmed: true } as const;
      const reference = (i: number) => {
        const value = proofs[i].reference.trim();
        return value ? { terminalReference: value } : {};
      };
      if (!claim.cardDestinations) return api.cashSessions.resolveCardReturn(claim.id, { ...amounts, ...reference(0) });
      return api.cashSessions.resolveCardReturn(claim.id, {
        ...amounts, terminalReturns: cards.map(({ paymentId, amountCents }, i) => ({
          paymentId, amountCents, terminalConfirmed: true as const, ...reference(i),
        })),
      });
    },
    onSuccess: () => {
      toast.success(t(returned ? "cardReturn.recorded" : "collection.released"));
      onClose();
    },
    onError: () => { toast.error(t("cardReturn.unknown")); },
    onSettled: () => {
      for (const key of ["products", "receipt", "inventory", "payment-review", "session"]) void client.invalidateQueries({ queryKey: [key] });
      void refresh();
    },
  });

  return <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
    <DialogContent className="gap-3 [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>{t("collection.review")}</DialogTitle>
        <DialogDescription className="rounded-xl bg-[hsl(var(--arabi-honey))] p-3 text-base font-medium text-[hsl(var(--arabi-warn))]">{t("cardReturn.hint")}</DialogDescription>
      </DialogHeader>
      <div className="rounded-xl bg-muted p-3">
        <Details claim={claim} />
        {claim.reasonCode && <div className="text-sm">{t(`orders.return.reason.${claim.reasonCode}`)}</div>}
        {claim.reason && <p className="text-sm"><bdi>{claim.reason}</bdi></p>}
      </div>
      <fieldset className="grid min-w-0 gap-3" disabled={save.isPending}>
        <ReturnOutcome name="card-outcome" decision={decision} onChange={value => {
          decide(value); verify(false); setCash(""); setProofs(cards?.map(blank) ?? []); setReason("");
        }} />
        {cards?.map(({ paymentId, amountCents, terminalReference }, i) => (
          <fieldset key={paymentId} className="grid min-w-0 gap-1 border-t pt-2">
            <legend className="pe-2 font-semibold">
              {t("receipt.method.card")} {i + 1} · <bdi dir="ltr" className="num text-lg">{formatMoney(amountCents / 100, claim.currency, locale)}</bdi>
            </legend>
            {terminalReference && <div>{t("cardReturn.original")} · <bdi dir="ltr">{terminalReference}</bdi></div>}
            {paymentId && <div>{t("cardReturn.payment")} · <bdi dir="ltr">{paymentId}</bdi></div>}
            {returned && <>
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                <ExactAmount label={t("cardReturn.card")} expected={amountCents} value={proofs[i].amount}
                  change={amount => update(i, { amount })} />
                <label className="min-w-0 font-medium"><span className="mb-1 block">{t("cardReturn.reference")}</span>
                  <Input maxLength={80} autoComplete="off" dir="auto" value={proofs[i].reference}
                    onChange={e => update(i, { reference: e.target.value })} />
                </label>
              </div>
              <label className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={proofs[i].confirmed}
                  onChange={e => update(i, { confirmed: e.target.checked })} />
                {t("pos.terminalRefunded")}
              </label>
            </>}
          </fieldset>
        ))}
        {returned && !cards && <p role="alert" className="text-destructive">{t("cardReturn.missing")}</p>}
        {returned && claim.cashCents > 0 && <ExactAmount label={t("cardReturn.cash")} expected={claim.cashCents}
          value={cash} change={value => { setCash(value); verify(false); }} />}
        {decision && <>
          <label className="font-medium"><span className="mb-1 block">{t("drawer.reviewNote")}</span>
            <Textarea dir="auto" rows={2} required maxLength={500} className="min-h-16 text-base" value={reason}
              onChange={e => { setReason(e.target.value); verify(false); }} />
          </label>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={stopped} onChange={e => stop(e.target.checked)} />
            {t("collection.stopped")}
          </label>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={verified} onChange={e => verify(e.target.checked)} />
            {t(returned ? "cardReturn.verified" : "cardReturn.unpaid")}
          </label>
        </>}
      </fieldset>
      {(offline || unavailable || save.isError) && <p role="alert" className="text-sm text-destructive">
        {t(offline ? "network.offline" : unavailable ? "common.loadError" : "cardReturn.unknown")}
      </p>}
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={onClose}>{t("common.close")}</Button>
        {unavailable || (returned && !cards) ? <Button disabled={checking || offline} onClick={retry}>{t("drawer.refresh")}</Button>
          : <Button className="h-auto min-h-11 whitespace-normal" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {t(save.isPending ? "common.loading" : !decision ? "drawer.reviewSave" : returned ? `cardReturn.${claim.kind}` : "cardReturn.release")}
          </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
