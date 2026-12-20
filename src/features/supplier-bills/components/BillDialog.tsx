import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AmountInput } from "@/components/AmountInput";
import { Input } from "@/components/ui/input";
import { useLedger } from "@/hooks/useLedger";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Supplier } from "@/types";
import { readMoney } from "@/utils/numbers";
import { SupplierEditor } from "./SupplierEditor";

export function BillDialog({ suppliers, selected, onClose }: {
  suppliers: Supplier[];
  selected?: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { refresh, explain } = useLedger();
  const [id, setId] = useState(selected ?? (suppliers.length === 1 ? suppliers[0].id : ""));
  const [creating, setCreating] = useState(false);
  const [invoice, setInvoice] = useState("");
  const [draft, setDraft] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const amount = readMoney(draft);
  const supplier = suppliers.find(row => row.id === id);
  const save = useMutation({
    mutationFn: async () => {
      if (!supplier || !amount) throw new Error("invalid");
      return api.supplierBills.create({ supplierId: id, supplierName: supplier.name, invoiceNumber: invoice.trim() || undefined,
        totalAmount: amount, dueDate: dueDate || undefined, note: note.trim() || undefined });
    },
    onSuccess: () => { void refresh(); onClose(); },
  });
  return (
    <Dialog open onOpenChange={next => !next && !save.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{t("bills.add")}</DialogTitle></DialogHeader>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-medium" htmlFor="bill-vendor">{t("bills.supplier")}</label>
            <Button variant="link" size="sm" onClick={() => setCreating(true)}><Plus />{t("suppliers.add")}</Button>
          </div>
          <select id="bill-vendor" className="h-11 w-full rounded-lg border bg-background px-3" required value={id} onChange={e => setId(e.target.value)}>
            <option value="">{t("bills.supplierSelected")}</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <label className="space-y-1 text-sm font-medium">{t("common.total")}
          <AmountInput required value={draft} onValueChange={setDraft} className="h-14 text-2xl font-bold" />
        </label>
        <label className="space-y-1 text-sm font-medium">{t("bills.invoiceNumber")}
          <Input maxLength={120} value={invoice} onChange={event => setInvoice(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm font-medium">{t("bills.dueDate")}
          <Input type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} />
        </label>
        <details>
          <summary className="cursor-pointer py-3 text-sm">{t("common.note")} ({t("common.optional")})</summary>
          <Input aria-label={t("common.note")} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
        </details>
        {save.isError && <p role="alert" className="text-destructive">{explain(save.error)}</p>}
        <DialogFooter className="sticky bottom-0 bg-card pt-2">
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={save.isPending || !supplier || amount == null || amount <= 0} onClick={() => save.mutate()}>{t("common.save")}</Button>
        </DialogFooter>
        {creating && <SupplierEditor onClose={() => setCreating(false)} onSave={row => setId(row.id)} />}
      </DialogContent>
    </Dialog>
  );
}
