import { useState } from "react";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { SupplierBill, SupplierCredit } from "@/types";
import { readMoney } from "@/utils/numbers";
import { minor } from "@/utils/purchases";

export function ApplyCredit({ bill, credits, onClose }: { bill: SupplierBill; credits: SupplierCredit[]; onClose: () => void }) {
  const { t } = useI18n();
  const money = useMoney();
  const { refresh, explain } = useLedger();
  const [id, setId] = useState(credits[0]?.id);
  const source = credits.find(c => c.id === id);
  const limit = Math.min(bill.remainingAmount, source?.available ?? 0);
  const [draft, setDraft] = useState<string>();
  const amount = readMoney(draft ?? limit.toFixed(2));
  const valid = !!amount && amount <= limit && !!source;
  const save = useDocumentSave(() => api.supplierBills.applyCredit(bill.id, { creditId: id, amount: amount! }), () => { void refresh(); onClose(); });
  return <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
    <DialogContent className="max-w-lg [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>{t("supplier.use")}</DialogTitle>
        <DialogDescription><bdi>{bill.supplierName}</bdi>{bill.invoiceNumber && <> · <bdi>{bill.invoiceNumber}</bdi></>}<br />{t("supplier.applyNote")}</DialogDescription>
      </DialogHeader>
      <label className="grid min-w-0 gap-1 text-sm font-medium">{t("supplier.creditFrom")}
        <NativeSelect disabled={save.locked} value={id} onChange={e => { setId(e.target.value); setDraft(undefined); }}>
          {credits.map(c => <option key={c.id} value={c.id}>{c.invoiceNumber} · {money(c.available)}</option>)}
        </NativeSelect>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">{t("common.amount")}<AmountInput className="h-14 text-2xl font-bold md:text-2xl" disabled={save.locked} value={draft ?? limit.toFixed(2)} onValueChange={setDraft} /></label>
      {valid ? <div className="flex flex-wrap justify-between gap-1 rounded-lg bg-muted p-3">
        {t("supplier.afterCredit")}<bdi className="num font-bold">{money((minor(bill.remainingAmount) - minor(amount)) / 100)}</bdi>
      </div> : amount != null && amount > limit ? <p role="alert" className="text-destructive">{t("ledger.invalidBalance")}</p> : null}
      {save.isError && <p role="alert" className="text-destructive">{explain(save.error)}</p>}
      <DialogFooter>
        <Button disabled={save.isPending} variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
        <Button size="lg" disabled={save.isPending || (!valid && !save.retryOnly)} onClick={() => save.mutate()}>{t("common.confirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
