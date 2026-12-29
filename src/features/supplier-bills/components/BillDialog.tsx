import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AmountInput } from "@/components/AmountInput";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { useLedgerEntry } from "@/hooks/useLedgerEntry";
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
  const save = useLedgerEntry(api.supplierBills.pendingCreate, onClose, body => {
    setId(body.supplierId);
    setInvoice(body.invoiceNumber ?? "");
    setDraft(body.totalAmount.toFixed(2));
    setDueDate(body.dueDate ?? "");
    setNote(body.note ?? "");
  });
  const saved = save.saved?.body;
  const [id, setId] = useState(saved?.supplierId ?? selected ?? (suppliers.length === 1 ? suppliers[0].id : ""));
  const [creating, setCreating] = useState(false);
  const [invoice, setInvoice] = useState(saved?.invoiceNumber ?? "");
  const [draft, setDraft] = useState(saved?.totalAmount.toFixed(2) ?? "");
  const [dueDate, setDueDate] = useState(saved?.dueDate ?? "");
  const [note, setNote] = useState(saved?.note ?? "");
  const amount = readMoney(draft);
  const supplier = suppliers.find(row => row.id === id);
  const ready = save.locked ? !!saved : !!supplier && amount != null && amount > 0;
  const submit = () => save.submit(async () => {
    if (save.saved) return api.supplierBills.create(save.saved.body, save.saved.key);
    if (!supplier || !amount) throw new Error("invalid");
    return api.supplierBills.create({ supplierId: id, supplierName: supplier.name, invoiceNumber: invoice.trim() || undefined,
      totalAmount: amount, dueDate: dueDate || undefined, note: note.trim() || undefined });
  });
  const title = t(save.locked ? "bills.reviewBill" : "bills.add");
  return (
    <Dialog open onOpenChange={next => !next && !save.isPending && onClose()}>
      <DialogContent className="max-w-xl gap-3.5 rounded-2xl [overflow-wrap:anywhere]">
        <DialogHeader><DialogTitle className="text-xl font-bold">{title}</DialogTitle></DialogHeader>
        {save.message && <p role="alert" className={saved ? "surface-warning p-3.5 text-sm font-medium text-warning" : "surface-danger p-3.5 text-sm font-medium"}>{save.message}</p>}
        <fieldset className="grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2" disabled={save.locked || save.isPending} aria-label={title}>
          <div className="col-span-full min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-semibold" htmlFor="bill-vendor">{t("bills.supplier")}</label>
              <Button variant="secondary" size="sm" onClick={() => setCreating(true)}><Plus />{t("suppliers.add")}</Button>
            </div>
            <NativeSelect id="bill-vendor" className="min-h-11 rounded-xl bg-muted/50" required value={id} onChange={e => setId(e.target.value)}>
              <option value="">{t("bills.supplierSelected")}</option>
              {saved ? <option value={saved.supplierId}>{saved.supplierName}</option> :
                suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </div>
          <label className="col-span-full grid min-w-0 gap-1.5 text-sm font-semibold">{t("common.total")}
            <AmountInput required value={draft} onValueChange={setDraft} className="min-h-14 rounded-xl bg-muted/50 text-2xl font-bold md:text-2xl" />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">{t("bills.invoiceNumber")}
            <Input className="min-h-11 rounded-xl bg-muted/50" dir="auto" maxLength={120} value={invoice} onChange={event => setInvoice(event.target.value)} />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">{t("bills.dueDate")}
            <Input className="min-h-11 rounded-xl bg-muted/50" type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} />
          </label>
          <details className="group col-span-full rounded-xl bg-muted/40 px-3.5 py-1" open={saved ? true : undefined}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              <span>{t("common.note")} ({t("common.optional")})</span>
              <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-xs">
                <Plus className="size-4 group-open:hidden" />
                <Minus className="hidden size-4 group-open:block" />
              </span>
            </summary>
            <div className="border-t py-3">
              <Input className="min-h-11 rounded-xl bg-card" dir="auto" aria-label={t("common.note")} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
            </div>
          </details>
        </fieldset>
        <DialogFooter className="bg-card pt-2 [@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:bottom-0">
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>{t(save.locked ? "common.close" : "common.cancel")}</Button>
          <Button size="lg" disabled={save.isPending || !ready} onClick={submit}>
            {t(save.isPending ? "common.loading" : saved ? "bills.retryBill" : "common.save")}
          </Button>
        </DialogFooter>
        {creating && <SupplierEditor onClose={() => setCreating(false)} onSave={row => setId(row.id)} />}
      </DialogContent>
    </Dialog>
  );
}
