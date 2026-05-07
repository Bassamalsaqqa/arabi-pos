import { useEffect, useState } from "react";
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
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Plus, Truck, AlertCircle, Pencil, Users } from "lucide-react";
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
type SupplierFormData = { name: string; phone?: string; note?: string };

export default function SupplierBillsPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const qc = useQueryClient();
  const { data: bills = [] } = useQuery({ queryKey: ["bills"], queryFn: () => api.supplierBills.list() });
  const { data: suppliers = [] } = useQuery({ queryKey: ["suppliers"], queryFn: () => api.supplierBills.listSuppliers() });
  const { data: session } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const [openAdd, setOpenAdd] = useState(false);
  const [payBill, setPayBill] = useState<SupplierBill | null>(null);
  const [supplierEdit, setSupplierEdit] = useState<Supplier | "new" | null>(null);
  const [supplierDetail, setSupplierDetail] = useState<Supplier | null>(null);

  const totalRemaining = bills.reduce((s, b) => s + b.remainingAmount, 0);
  const unpaidCount = bills.filter((b) => b.status !== "paid").length;

  const createMut = useMutation({
    mutationFn: (d: SupplierBillCreateInput) => api.supplierBills.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bills"] }); toast.success(t("common.save")); setOpenAdd(false); },
  });
  const payMut = useMutation({
    mutationFn: ({ id, amount, method, cashSessionId }: { id: string; amount: number; method: SupplierBillPaymentMethod; cashSessionId?: string }) =>
      api.supplierBills.pay(id, { amount, method, cashSessionId }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bills"] }); toast.success(t("bills.payNow")); setPayBill(null); },
  });
  const supplierMut = useMutation({
    mutationFn: (data: SupplierFormData & { id?: string }) =>
      data.id ? api.supplierBills.updateSupplier(data.id, data) : api.supplierBills.createSupplier(data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["suppliers"] }); toast.success(t("common.save")); setSupplierEdit(null); },
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("bills.title")}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setSupplierEdit("new")} className="gap-2"><Plus className="h-4 w-4" />{t("suppliers.add")}</Button>
            <Button onClick={() => setOpenAdd(true)} className="bg-gradient-primary gap-2"><Plus className="h-4 w-4" />{t("bills.add")}</Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
        <StatTile label={t("bills.remaining")} value={money(totalRemaining)} icon={<AlertCircle className="h-4 w-4" />} tone="warning" />
        <StatTile label={t("dashboard.unpaidBills")} value={String(unpaidCount)} icon={<Truck className="h-4 w-4" />} />
        <StatTile label={t("bills.title")} value={String(bills.length)} icon={<Truck className="h-4 w-4" />} />
      </div>

      <div className="card-surface overflow-hidden mb-6">
        <div className="px-4 py-3 border-b font-semibold flex items-center gap-2"><Users className="h-4 w-4" />{t("suppliers.title")}</div>
        {suppliers.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted-foreground">{t("common.empty")}</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-start p-3">{t("common.name")}</th>
                <th className="text-start p-3 hidden sm:table-cell">{t("common.phone")}</th>
                <th className="text-start p-3 hidden md:table-cell">{t("common.note")}</th>
                <th className="text-end p-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {suppliers.map((s) => (
                <tr key={s.id} className="hover:bg-muted/30 cursor-pointer" onClick={() => setSupplierDetail(s)}>
                  <td className="p-3 font-medium">{s.name}</td>
                  <td className="p-3 hidden sm:table-cell num text-muted-foreground" dir="ltr">{s.phone ?? "—"}</td>
                  <td className="p-3 hidden md:table-cell text-muted-foreground truncate max-w-[20rem]">{s.note ?? "—"}</td>
                  <td className="p-3 text-end" onClick={(e) => e.stopPropagation()}>
                    <Button size="icon" variant="ghost" onClick={() => setSupplierEdit(s)} aria-label={t("suppliers.edit")}><Pencil className="h-4 w-4" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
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
              {bills.map((b) => {
                const liveName = suppliers.find((s) => s.id === b.supplierId)?.name ?? b.supplierName;
                return (
                <tr key={b.id} className="hover:bg-muted/30">
                  <td className="p-3 font-medium">{liveName}</td>
                  <td className="p-3 hidden md:table-cell text-muted-foreground">{b.invoiceNumber ?? "—"}</td>
                  <td className="p-3 hidden lg:table-cell num text-muted-foreground">{b.dueDate ? formatDate(b.dueDate, locale) : "—"}</td>
                  <td className="p-3 text-end font-semibold num">{money(b.totalAmount)}</td>
                  <td className="p-3 text-end num text-success">{money(b.paidAmount)}</td>
                  <td className="p-3 text-end num font-semibold text-accent">{money(b.remainingAmount)}</td>
                  <td className="p-3 text-center"><BillStatus status={b.status} dueDate={b.dueDate} /></td>
                  <td className="p-3 text-end">
                    {b.status !== "paid" && (
                      <Button size="sm" onClick={() => setPayBill(b)} className="bg-primary">{t("bills.payNow")}</Button>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <BillDialog open={openAdd} onClose={() => setOpenAdd(false)} suppliers={suppliers} onSubmit={(d) => createMut.mutate(d)} />
      <PayDialog
        bill={payBill}
        sessionOpen={!!session}
        onClose={() => setPayBill(null)}
        onSubmit={(amount, method) => payBill && payMut.mutate({ id: payBill.id, amount, method, cashSessionId: method === "cash" ? session?.id : undefined })}
      />
      <SupplierDialog
        target={supplierEdit}
        onClose={() => setSupplierEdit(null)}
        onSubmit={(d) => supplierMut.mutate({ ...d, id: supplierEdit && supplierEdit !== "new" ? supplierEdit.id : undefined })}
      />
      <SupplierDetailDrawer supplier={supplierDetail} bills={bills} onClose={() => setSupplierDetail(null)} money={money} locale={locale} />
    </PageContainer>
  );
}

function SupplierDialog({ target, onClose, onSubmit }: { target: Supplier | "new" | null; onClose: () => void; onSubmit: (d: SupplierFormData) => void }) {
  const { t } = useI18n();
  const editing = target && target !== "new" ? target : null;
  const open = target !== null;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? "");
    setPhone(editing?.phone ?? "");
    setNote(editing?.note ?? "");
  }, [open, editing]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? t("suppliers.edit") : t("suppliers.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label className="mb-1.5 block">{t("common.name")}</Label><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><Label className="mb-1.5 block">{t("common.phone")}</Label><Input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" /></div>
          <div><Label className="mb-1.5 block">{t("common.note")}</Label><Input value={note} onChange={(e) => setNote(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!name.trim()} className="bg-gradient-primary"
            onClick={() => onSubmit({ name: name.trim(), phone: phone.trim() || undefined, note: note.trim() || undefined })}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SupplierDetailDrawer({ supplier, bills, onClose, money, locale }: { supplier: Supplier | null; bills: SupplierBill[]; onClose: () => void; money: (n: number) => string; locale: "ar" | "en" }) {
  const { t } = useI18n();
  const related = supplier ? bills.filter((b) => b.supplierId === supplier.id) : [];
  const totals = related.reduce(
    (acc, b) => ({ total: acc.total + b.totalAmount, paid: acc.paid + b.paidAmount, remaining: acc.remaining + b.remainingAmount }),
    { total: 0, paid: 0, remaining: 0 },
  );
  return (
    <Sheet open={!!supplier} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader><SheetTitle>{supplier?.name}</SheetTitle></SheetHeader>
        {supplier && (
          <div className="mt-6 space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-xs text-muted-foreground">{t("common.phone")}</div>
                <div className="num" dir="ltr">{supplier.phone ?? "—"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">{t("common.note")}</div>
                <div>{supplier.note ?? "—"}</div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="card-surface p-3 text-center">
                <div className="text-[11px] text-muted-foreground">{t("common.total")}</div>
                <div className="font-semibold num">{money(totals.total)}</div>
              </div>
              <div className="card-surface p-3 text-center">
                <div className="text-[11px] text-muted-foreground">{t("bills.paid")}</div>
                <div className="font-semibold num text-success">{money(totals.paid)}</div>
              </div>
              <div className="card-surface p-3 text-center">
                <div className="text-[11px] text-muted-foreground">{t("bills.remaining")}</div>
                <div className="font-semibold num text-accent">{money(totals.remaining)}</div>
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-2">{t("suppliers.history")}</div>
              {related.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-6">{t("common.empty")}</div>
              ) : (
                <div className="divide-y border rounded-md">
                  {related.map((b) => (
                    <div key={b.id} className="p-3 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="font-medium">{b.invoiceNumber ?? `#${b.id.slice(-5)}`}</div>
                          <div className="text-xs text-muted-foreground num">{formatDate(b.createdAt, locale)}</div>
                        </div>
                        <div className="text-end">
                          <div className="font-semibold num">{money(b.totalAmount)}</div>
                          <div className="text-xs num text-accent">{money(b.remainingAmount)}</div>
                        </div>
                      </div>
                      {b.payments.length > 0 && (
                        <div className="text-xs space-y-1 ps-2 border-s">
                          {b.payments.map((p) => (
                            <div key={p.id} className="flex items-center justify-between gap-2">
                              <span className="text-muted-foreground">
                                {formatDate(p.paidAt, locale)} · {p.method === "cash" ? t("pos.cash") : p.method === "card" ? t("pos.card") : t("bills.method.transfer")}
                              </span>
                              <span className="flex items-center gap-1.5">
                                {p.method === "cash" && p.cashSessionId && (
                                  <span className="px-1.5 py-0.5 rounded bg-info/15 text-info text-[10px] font-semibold uppercase">
                                    {t("bills.payment.session")}
                                  </span>
                                )}
                                <span className="num font-medium">{money(p.amount)}</span>
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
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
  const [supplierId, setSupplierId] = useState<string>("");
  const [invoiceNumber, setInv] = useState("");
  const [totalAmount, setTotal] = useState(0);
  const [dueDate, setDue] = useState("");
  const noSuppliers = suppliers.length === 0;

  useEffect(() => {
    if (!open) return;
    setSupplierId((prev) => prev || suppliers[0]?.id || "");
    setInv("");
    setTotal(0);
    setDue("");
  }, [open, suppliers]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("bills.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          {noSuppliers && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{t("bills.noSuppliers")}</span>
            </div>
          )}
          <div>
            <Label className="mb-1.5 block">{t("bills.supplier")}</Label>
            <Select value={supplierId} onValueChange={setSupplierId} disabled={noSuppliers}>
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
          <Button disabled={noSuppliers || !supplierId || totalAmount <= 0} className="bg-gradient-primary"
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

  useEffect(() => {
    if (!bill) return;
    setAmount(0);
    setMethod(sessionOpen ? "cash" : "transfer");
  }, [bill?.id, sessionOpen]);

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
