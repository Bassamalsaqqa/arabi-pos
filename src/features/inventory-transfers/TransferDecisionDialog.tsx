import { useState } from "react";
import { AmountInput } from "@/components/AmountInput";
import { TransferUnitCost } from "@/components/TransferUnitCost";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { TransferDecision } from "@/types";
import { formatQuantity } from "@/utils/numbers";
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
  const [id, setId] = useState(choices[0]?.id);
  const [decision, setDecision] = useState<TransferDecision>(options[0]);
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const selected = choices.find(item => item.id === id);
  const quantity = selected && validateUnits(text, selected[field], selected.unit);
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
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t(`transfer.${action}`)}</DialogTitle>
        <DialogDescription>{branch(transfer, locale)} · <bdi>{transfer.transferNumber}</bdi></DialogDescription>
      </DialogHeader>
      <fieldset disabled={save.locked} className="min-w-0 space-y-3 text-sm">
        {discrepancy && selected ? <>
          {choices.length > 1 ? <label className="block">{t("transfer.product")}
            <NativeSelect value={id} onChange={e => { setId(e.target.value); setText(""); }}>
              {choices.map(item => <option value={item.id} key={item.id}>{stockLabel(itemName(item, locale), item)}</option>)}
            </NativeSelect>
          </label> : <bdi className="block font-semibold">{stockLabel(itemName(selected, locale), selected)}</bdi>}
          <TransferUnitCost cost={selected.unitCostSnapshot} rounded={selected.costRounded} />
          <label className="block">{t("transfer.decision")}
            <NativeSelect value={decision} onChange={e => setDecision(e.target.value as TransferDecision)}>
              {options.map(key => <option key={key} value={key}>{t(`transfer.${key}`)}</option>)}
            </NativeSelect>
          </label>
          <p className="text-muted-foreground">{t(decision === "rejected" ? "transfer.rejectedHint" : decision === "returned" ? "transfer.returnHint" : "transfer.lostHint")}</p>
          <label className="block">
            <span className="flex flex-wrap justify-between gap-1">{t("common.quantity")} · {t(`products.unit.${selected.unit}`)}
              <span className="text-muted-foreground">{t(fromRejected ? "transfer.rejected" : "transfer.remaining")} <bdi>{formatQuantity(selected[field], selected.unit, locale)}</bdi></span>
            </span>
            <AmountInput quantity value={text} onValueChange={setText} aria-label={t("common.quantity")} aria-invalid={!!text && !quantity} />
          </label>
          {text && !quantity && <p role="alert" className="text-destructive">{t("transfer.invalid")}</p>}
        </> : <p>{t(action === "send" ? "transfer.sendHint" : "transfer.cancelHint")}</p>}
        {action !== "send" && <label className="block">{t("products.adjust.reason")}<Input maxLength={300} value={reason}
          required onChange={e => setReason(e.target.value)} /></label>}
        {save.error && <p role="alert" className="text-destructive">{t(transferError(save.error))}</p>}
      </fieldset>
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={onCancel}>{t("common.cancel")}</Button>
        <Button disabled={save.isPending || !ready} onClick={() => save.mutate()}>{t(save.isPending ? "common.loading" : "common.confirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
