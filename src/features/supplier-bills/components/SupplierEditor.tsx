import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLedger } from "@/hooks/useLedger";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Supplier } from "@/types";
import { toWesternDigits } from "@/utils/numbers";

export function SupplierEditor({ supplier, onClose, onSave }: {
  supplier?: Supplier;
  onClose: () => void;
  onSave?: (row: Supplier) => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { explain } = useLedger();
  const [name, setName] = useState(supplier?.name ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [note, setNote] = useState(supplier?.note ?? "");
  const save = useMutation({
    mutationFn: async () => {
      const data = { name: name.trim(), phone: phone.trim(), note: note.trim() };
      const row = supplier ? await api.supplierBills.updateSupplier(supplier.id, data) : await api.supplierBills.createSupplier(data);
      if (!row) throw new Error("supplier");
      return row;
    },
    onSuccess: row => {
      qc.setQueryData<Supplier[]>(["suppliers"], old => [row, ...(old ?? []).filter(s => s.id !== row.id)].sort((a, b) => a.name.localeCompare(b.name)));
      void qc.invalidateQueries({ queryKey: ["suppliers"] });
      onSave?.(row);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={next => !next && !save.isPending && onClose()}>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader><DialogTitle className="text-xl font-bold">{t(supplier ? "suppliers.edit" : "suppliers.add")}</DialogTitle></DialogHeader>
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">{t("common.name")}
          <Input className="min-h-11 rounded-xl bg-muted/50" autoFocus dir="auto" maxLength={160} required value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">{t("common.phone")}
          <Input className="num min-h-11 rounded-xl bg-muted/50" inputMode="tel" dir="ltr" maxLength={40} value={phone} onChange={e => setPhone(toWesternDigits(e.target.value))} />
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">{t("common.note")}
          <Input className="min-h-11 rounded-xl bg-muted/50" dir="auto" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
        </label>
        {save.isError && <p role="alert" className="surface-danger px-3.5 py-2.5 text-sm font-medium">{explain(save.error)}</p>}
        <DialogFooter className="sticky bottom-0 bg-card pt-2">
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={save.isPending || !name.trim()} onClick={() => save.mutate()}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
