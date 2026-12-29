import { useState } from "react";
import { QuantityInput } from "@/components/QuantityInput";
import { TransferUnitCost } from "@/components/TransferUnitCost";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { TransferDecision } from "@/types";
import { formatQuantity, measuredUnit, remainingQuantityDraft, type QuantityDraft } from "@/utils/numbers";
import { stockLabel } from "@/utils/catalog";
import { branch, itemName, transferError, validateUnits, type EditTransfer } from "./transfer";

export type Decision = "send" | "cancel" | "discrepancy" | "resolve";

export function TransferDecisionDialog({ transfer, action, onSaved, onCancel }: EditTransfer & { action: Decision }) {
  const { t, locale } = useI18n();
  const fromRejected = action === "resolve";
  const discrepancy = action === "discrepancy" || fromRejected;
  const options: TransferDecision[] = transfer.direction === "inbound" ? ["rejected", "damaged"] : ["returned", "damaged", "missing"];
  const field = fromRejected ? "rejectedQuantity" : "receivableQuantity";
  const choices = transfer.items.filter(item => item[field] > 0);
  const [entry, setEntry] = useState<{ id: string; draft?: QuantityDraft }>();
  const [decision, setDecision] = useState<TransferDecision>(options[0]);
  const [reason, setReason] = useState("");
  const selected = entry ? choices.find(item => item.id === entry.id) : choices[0];
  const draft = entry?.draft ?? remainingQuantityDraft(selected?.unit, selected?.[field]);
  const quantity = selected && validateUnits(draft, selected[field], selected.unit);
  const { revision } = transfer;
  const save = useDocumentSave(async () => {
    if (action === "send") return api.inventoryTransfers.send(transfer.id, revision);
    if (action === "cancel") return api.inventoryTransfers.cancel(transfer.id, revision, reason.trim());
    if (!selected || !quantity) throw new Error("transfer/invalid");
    return api.inventoryTransfers.resolve(transfer.id, { expectedRevision: revision, itemId: selected.id,
      quantity, action: decision, fromRejected, reason: reason.trim() });
  }, onSaved);
  const ready = action === "send" || (reason.trim() && (!discrepancy || quantity));
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onCancel(); }}>
    <DialogContent className="rounded-3xl [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>{t(`transfer.${action}`)}</DialogTitle>
        <DialogDescription><bdi>{branch(transfer, locale)}</bdi> · <bdi>{transfer.transferNumber}</bdi></DialogDescription>
      </DialogHeader>
      <fieldset disabled={save.locked} className="min-w-0 space-y-3 text-sm">
        {discrepancy && selected ? <>
          {choices.length > 1 ? <label className="grid min-w-0 gap-1.5 font-medium">{t("transfer.product")}
            <NativeSelect value={selected.id} onChange={e => setEntry({ id: e.target.value })}>
              {choices.map(item => <option value={item.id} key={item.id}>{stockLabel(itemName(item, locale), item)}</option>)}
            </NativeSelect>
          </label> : <bdi className="block text-base font-bold">{stockLabel(itemName(selected, locale), selected)}</bdi>}
          <TransferUnitCost unit={selected.unit} cost={selected.unitCostSnapshot} rounded={selected.costRounded} />
          <label className="grid min-w-0 gap-1.5 font-medium">{t("transfer.decision")}
            <NativeSelect value={decision} onChange={e => setDecision(e.target.value as TransferDecision)}>
              {options.map(key => <option key={key} value={key}>{t(`transfer.${key}`)}</option>)}
            </NativeSelect>
          </label>
          <p className="rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2 text-sm text-[hsl(var(--warning))]">{t(decision === "rejected" ? "transfer.rejectedHint" : decision === "returned" ? "transfer.returnHint" : "transfer.lostHint")}</p>
          <p className="text-muted-foreground">{t(fromRejected ? "transfer.rejected" : "transfer.remaining")} <bdi className="font-semibold text-foreground">{formatQuantity(selected[field], selected.unit, locale)}</bdi></p>
          <QuantityInput unit={selected.unit} value={draft} onValueChange={draft => setEntry({ id: selected.id, draft })}
            label={t("common.quantity")} aria-label={measuredUnit(selected.unit) ? undefined : t("common.quantity")} aria-invalid={!!draft.text && !quantity} />
          {draft.text && !quantity && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-destructive">{t("transfer.invalid")}</p>}
        </> : <p className="rounded-xl bg-muted/50 px-3 py-2">{t(action === "send" ? "transfer.sendHint" : "transfer.cancelHint")}</p>}
        {action !== "send" && <label className="grid min-w-0 gap-1.5 font-medium">{t("products.adjust.reason")}<Input dir="auto" maxLength={300} value={reason}
          required onChange={e => setReason(e.target.value)} /></label>}
        {save.error && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-destructive">{t(transferError(save.error))}</p>}
      </fieldset>
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={onCancel}>{t("common.cancel")}</Button>
        <Button disabled={save.isPending || !ready} onClick={() => save.mutate()}>{t(save.isPending ? "common.loading" : "common.confirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
