import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDate } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { PageContainer, PageHeader, EmptyState, StatTile } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Plus, Truck, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import type { Supplier, SupplierBill } from "@/types";
import { parseLocalizedNumber } from "@/utils/numbers";

type SupplierBillCreateInput = {
  supplierId: string;
  supplierName: string;
  invoiceNumber?: string;
  totalAmount: number;
  dueDate?: string;
};

type SupplierBillPaymentMethod = "cash" | "card" | "transfer";

export default function SupplierBillsPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const qc = useQueryClient();
  const { data: bills = [] } = useQuery({ queryKey: ["bills"], queryFn: () => api.supplierBills.list() });
  const { data: suppliers = [] } = useQuery({ queryKey: ["suppliers"], queryFn: () => api.supplierBills.listSuppliers() });
  const { data: session } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const [openAdd, setOpenAdd] = useState(false);
  const [payBill, setPayBill] = useState<SupplierBill | null>(null);

  const totalRemaining = bills.reduce((s, b) => s + b.remainingAmount, 0);
  const unpaidCount = bills.filter((b) => b.status !== "paid").length;

  const createMut = useMutation({
    mutationFn: (d: SupplierBillCreateInput) => api.supplierBills.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bills"] }); toast.success(t("common.save")); setOpenAdd(false); },
  });
  const payMut = useMutation({
    mutationFn: ({ id, amount, method }: { id: string; amount: number; method: SupplierBillPaymentMethod }) =>
      api.supplierBills.pay(id, { amount, method }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bills"] }); toast.success(t("bills.payNow")); setPayBill(null); },
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("bills.title")}
        actions={<Button onClick={() => setOpenAdd(true)} className="bg-gradient-primary gap-2"><Plus className="h-4 w-4" />{t("bills.add")}</Button>}
      />

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
        <StatTile label={t("bills.remaining")} value={money(totalRemaining)} icon={<AlertCircle className="h-4 w-4" />} tone="warning" />
        <StatTile label={t("dashboard.unpaidBills")} value={String(unpaidCount)} icon={<Truck className="h-4 w-4" />} />
        <StatTile label={t("bills.title")} value={String(bills.length)} icon={<Truck className="h-4 w-4" />} />
      </div>

      {bills.length === 0 ? <EmptyState title={t("common.empty")} /> : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-start p-3">{t("bills.supplier")}</th>
                <th className="text-start p-3 hidden md:table-cell">{t("bills.invoiceNumber")}</th>
                <th className="text-start p-3 hidden lg:table-cell">{t("bills.dueDate")}</th>
                <th className="text-end p-3">{t("common.total")}</th>
                <th className="text-end p-3">{t("bills.paid")}</th>
                <th className="text-end p-3">{t("bills.remaining")}</th>
                <th className="text-center p-3">{t("common.status")}</th>
                <th className="text-end p-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {bills.map((b) => (
                <tr key={b.id} className="hover:bg-muted/30">
                  <td className="p-3 font-medium">{b.supplierName}</td>
                  <td className="p-3 hidden md:table-cell text-muted-foreground">{b.invoiceNumber ?? "—"}</td>
                  <td className="p-3 hidden lg:table-cell num text-muted-foreground">{b.dueDate ? formatDate(b.dueDate, locale) : "—"}</td>
                  <td className="p-3 text-end font-semibold num">{money(b.totalAmount)}</td>
                  <td className="p-3 text-end num text-success">{money(b.paidAmount)}</td>
                  <td className="p-3 text-end num font-semibold text-accent">{money(b.remainingAmount)}</td>
                  <td className="p-3 text-center">
                    <BillStatus status={b.status} dueDate={b.dueDate} />
                  </td>
                  <td className="p-3 text-end">
                    {b.status !== "paid" && (
                      <Button size="sm" onClick={() => setPayBill(b)} className="bg-primary">{t("bills.payNow")}</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <BillDialog open={openAdd} onClose={() => setOpenAdd(false)} suppliers={suppliers} onSubmit={(d) => createMut.mutate(d)} />
      <PayDialog bill={payBill} sessionOpen={!!session} onClose={() => setPayBill(null)} onSubmit={(amount, method) => payBill && payMut.mutate({ id: payBill.id, amount, method })} />
    </PageContainer>
  );
}

function BillStatus({ status, dueDate }: { status: SupplierBill["status"]; dueDate?: string }) {
  const { t } = useI18n();
  const overdue = status !== "paid" && dueDate && new Date(dueDate) < new Date();
  if (overdue) {
    return <span className="text-xs font-semibold px-2 py-1 rounded-full bg-destructive/15 text-destructive">{t("bills.statusOverdue")}</span>;
  }
  const map = {
    paid: { cls: "bg-success/15 text-success", label: t("bills.statusPaid") },
    partial: { cls: "bg-info/15 text-info", label: t("bills.statusPartial") },
    unpaid: { cls: "bg-destructive/15 text-destructive", label: t("bills.statusUnpaid") },
  };
  const m = map[status];
  return <span className={`text-xs font-semibold px-2 py-1 rounded-full ${m.cls}`}>{m.label}</span>;
}

function BillDialog({
  open,
  onClose,
  onSubmit,
  suppliers,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: SupplierBillCreateInput) => void;
  suppliers: Supplier[];
}) {
  const { t } = useI18n();
  const [supplierId, setSupplierId] = useState<string>(suppliers[0]?.id ?? "");
  const [invoiceNumber, setInv] = useState("");
  const [totalAmount, setTotal] = useState(0);
  const [dueDate, setDue] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("bills.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div>
            <Label className="mb-1.5 block">{t("bills.supplier")}</Label>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="mb-1.5 block">{t("bills.invoiceNumber")}</Label><Input value={invoiceNumber} onChange={(e) => setInv(e.target.value)} /></div>
            <div><Label className="mb-1.5 block">{t("common.total")}</Label><Input type="text" inputMode="decimal" value={totalAmount || ""} onChange={(e) => setTotal(parseLocalizedNumber(e.target.value) || 0)} className="text-end num" /></div>
          </div>
          <div><Label className="mb-1.5 block">{t("bills.dueDate")}</Label><Input type="date" value={dueDate} onChange={(e) => setDue(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!supplierId || totalAmount <= 0} className="bg-gradient-primary"
            onClick={() => {
              const sup = suppliers.find((s) => s.id === supplierId);
              onSubmit({ supplierId, supplierName: sup?.name ?? "—", invoiceNumber: invoiceNumber || undefined, totalAmount, dueDate: dueDate || undefined });
            }}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PayDialog({ bill, sessionOpen, onClose, onSubmit }: { bill: SupplierBill | null; sessionOpen: boolean; onClose: () => void; onSubmit: (amount: number, method: SupplierBillPaymentMethod) => void }) {
  const { t } = useI18n();
  const money = useMoney();
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<SupplierBillPaymentMethod>("cash");
  const cashBlocked = method === "cash" && !sessionOpen;
  return (
    <Dialog open={!!bill} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("bills.payNow")}</DialogTitle></DialogHeader>
        {bill && (
          <div className="space-y-4">
            <div className="card-surface p-3 text-sm flex items-center justify-between">
              <span className="text-muted-foreground">{t("bills.remaining")}</span>
              <span className="font-semibold num">{money(bill.remainingAmount)}</span>
            </div>
            <div><Label className="mb-1.5 block">{t("common.amount")}</Label><Input type="text" inputMode="decimal" autoFocus value={amount || ""} onChange={(e) => setAmount(parseLocalizedNumber(e.target.value) || 0)} className="text-end num h-12 text-lg" /></div>
            <div>
              <Label className="mb-1.5 block">{t("bills.payment.method")}</Label>
              <Select value={method} onValueChange={(v) => setMethod(v as SupplierBillPaymentMethod)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">{t("pos.cash")}</SelectItem>
                  <SelectItem value="card">{t("pos.card")}</SelectItem>
                  <SelectItem value="transfer">{t("bills.method.transfer")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {cashBlocked && (
              <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{t("bills.requireSession")}</span>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={amount <= 0 || cashBlocked || (bill ? amount > bill.remainingAmount : false)} className="bg-gradient-primary"
            onClick={() => { onSubmit(amount, method); setAmount(0); }}>{t("common.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
