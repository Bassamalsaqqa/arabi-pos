import { useState } from "react";
import { useStore } from "@/app/StoreProvider";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { CashSessionStats, CloseCashSessionInput } from "@/types";
import { moneyText, readMoney } from "@/utils/numbers";
import { DrawerBreakdown } from "./DrawerBreakdown";

const ils = [200, 100, 50, 20, 10, 5, 2, 1, 0.50, 0.10];

export function CloseDialog({ stats, busy, blocked, error, onCancel, onSubmit }: {
  stats: CashSessionStats;
  busy: boolean;
  blocked?: boolean;
  error?: string;
  onCancel: () => void;
  onSubmit: (draft: CloseCashSessionInput) => void;
}) {
  const { store } = useStore();
  const { t, locale } = useI18n();
  const money = useMoney();
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [denominations, setDenominations] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const rows = ils.map(value => ({ value, count: Number(counts[value] || 0) }));
  const total = rows.reduce((n, row) => n + Math.round(row.value * 100) * row.count, 0);
  const valid = Object.values(counts).some(v => v !== "") && Object.values(counts).every(v => /^\d{0,7}$/.test(v) && Number(v) <= 1000000);
  const amount = denominations ? (valid && total <= 999999999999 ? total / 100 : null) : readMoney(draft);
  const delta = amount !== null && stats.expectedCash !== null
    ? (Math.round(amount * 100) - Math.round(stats.expectedCash * 100)) / 100 : null;
  const counted = amount == null ? "—" : money(amount);
  const threshold = store?.settings?.cashControl?.varianceApprovalThreshold ?? 5;
  const needsReason = (delta !== null && Math.abs(delta) > threshold) || error === t("drawer.reasonRequired");
  const reasonVisible = stats.blindClose || (delta !== null && delta !== 0) || needsReason;
  const canCount = store?.currency === "ILS" && store.settings?.cashControl?.denominationCountEnabled !== false;
  return (
    <Dialog open onOpenChange={next => !next && !busy && onCancel()}>
      <DialogContent className="gap-3">
        <DialogHeader>
          <DialogTitle>{t("session.close")}</DialogTitle>
          <DialogDescription>{t(stats.blindClose ? "drawer.blind" : "drawer.newCount")}</DialogDescription>
        </DialogHeader>
        {!stats.blindClose && <details className="rounded-lg bg-muted px-3">
          <summary className="min-h-11 cursor-pointer py-3">
            {t("session.expectedCash")} <bdi className="num ms-2 font-bold">{money(stats.expectedCash)}</bdi>
          </summary>
          <div className="pb-2"><DrawerBreakdown stats={stats} /></div>
        </details>}
        {canCount && <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          {[false, true].map(mode => <Button key={String(mode)} type="button" variant={denominations === mode ? "outline" : "ghost"}
            className="whitespace-normal px-1 [overflow-wrap:anywhere] aria-pressed:font-bold" aria-pressed={mode === denominations} onClick={() => setDenominations(mode)}>
            {mode ? (locale === "ar" ? "حسب الفئات" : "Denominations") : (locale === "ar" ? "إجمالي مباشر" : "Direct total")}
          </Button>)}
        </div>}
        {!denominations ? <div className="space-y-2">
          <Label htmlFor="closing-amount">{t("session.closingAmount")}</Label>
          <AmountInput id="closing-amount" autoFocus required value={draft} onValueChange={setDraft}
            placeholder="0.00" className="h-14 text-2xl font-bold" />
        </div> : <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {ils.map(value => <label key={value} className="grid min-w-0 grid-cols-1 items-center gap-1 text-sm sm:grid-cols-[1fr_minmax(4rem,1fr)]">
            <bdi className="num font-semibold">{money(value)}</bdi>
            <Input id={`denomination-${value}`} inputMode="numeric" dir="ltr" placeholder="0" className="num h-11 min-w-12 flex-1 px-1 text-center"
              value={counts[value] ?? ""} onChange={event => {
                const next = moneyText(event.target.value);
                setCounts(prev => ({ ...prev, [value]: next }));
              }} aria-invalid={!!counts[value] && (!/^\d+$/.test(counts[value]) || Number(counts[value]) > 1000000)} />
          </label>)}
          <div className="col-span-full flex flex-wrap justify-between border-t pt-2 font-bold">
            {t("common.total")}<bdi className="num">{counted}</bdi>
          </div>
        </div>}
        {delta !== null && <div role="status" className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-muted px-3 py-2 font-semibold">
          {t(delta < 0 ? "session.diffShort" : delta > 0 ? "session.diffOver" : "session.diffMatch")}
          <bdi className="num text-lg">{money(Math.abs(delta))}</bdi>
        </div>}
        {reasonVisible && <div className="space-y-1">
          <Label htmlFor="variance-reason">{t("drawer.reason")}{!needsReason && " (" + t("common.optional") + ")"}</Label>
          <Input id="variance-reason" required={needsReason} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
        </div>}
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm text-muted-foreground">{t("session.closeNote")} ({t("common.optional")})</summary>
          <Textarea aria-label={t("session.closeNote")} rows={2} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
        </details>
        <DialogFooter className="sticky -bottom-4 flex-row flex-wrap items-center justify-end border-t bg-card py-3 sm:-bottom-6 [&>button]:w-auto">
          {error && <p role="alert" className="w-full text-sm font-medium text-destructive">{error}</p>}
          <Button variant="outline" onClick={onCancel} disabled={busy}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={busy || blocked || !stats.review || amount === null || (needsReason && !reason.trim())}
            onClick={() => stats.review && onSubmit({
              review: stats.review,
              closingAmount: denominations ? undefined : amount ?? undefined,
              denominations: denominations ? rows : undefined,
              varianceReason: reasonVisible ? reason.trim() || undefined : undefined,
              notes: note.trim() || undefined,
            })}>{t(busy ? "common.loading" : "session.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
