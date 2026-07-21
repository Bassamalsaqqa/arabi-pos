import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { PageContainer, PageHeader, StatTile, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Users, ArrowDownLeft, ArrowUpRight, X } from "lucide-react";
import { toast } from "sonner";
import type { Customer } from "@/types";
import { parseLocalizedNumber } from "@/utils/numbers";

export default function CustomerDebtsPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const qc = useQueryClient();
  const { data: customers = [] } = useQuery({ queryKey: ["customers"], queryFn: () => api.customerDebts.listCustomers() });
  const { data: total = 0 } = useQuery({ queryKey: ["debts", "outstanding"], queryFn: () => api.customerDebts.totalOutstanding() });
  const [openAdd, setOpenAdd] = useState(false);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [openPay, setOpenPay] = useState(false);

  const { data: history = [] } = useQuery({
    queryKey: ["debts", "history", selected?.id],
    queryFn: () => selected ? api.customerDebts.history(selected.id) : Promise.resolve([]),
    enabled: !!selected,
  });

  const createMut = useMutation({
    mutationFn: (d: { name: string; phone?: string }) => api.customerDebts.createCustomer(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["customers"] }); toast.success(t("common.save")); setOpenAdd(false); },
  });
  const payMut = useMutation({
    mutationFn: ({ id, amount }: { id: string; amount: number }) => api.customerDebts.recordPayment(id, amount),
    onSuccess: () => { qc.invalidateQueries(); toast.success(t("debts.recordPayment")); setOpenPay(false); },
  });

  return (
    <PageContainer>
      <PageHeader title={t("debts.title")}
        actions={<AnimatedButton variant="sweep" onClick={() => setOpenAdd(true)}>{t("debts.addCustomer")}</AnimatedButton>} />

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
        <StatTile label={t("debts.totalDebt")} value={money(total)} icon={<Users className="h-4 w-4" />} tone="destructive" />
        <StatTile label={t("nav.customerDebts")} value={String(customers.length)} icon={<Users className="h-4 w-4" />} />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-1 card-surface overflow-hidden">
          <div className="p-3 border-b font-semibold text-sm">{t("nav.customerDebts")}</div>
          {customers.length === 0 ? <div className="p-6 text-sm text-muted-foreground text-center">{t("common.empty")}</div> :
            <ul className="divide-y max-h-[60vh] overflow-y-auto scroll-soft">
              {customers.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setSelected(c)}
                    className={`w-full text-start p-3 hover:bg-muted/40 transition-colors ${selected?.id === c.id ? "bg-primary-soft" : ""}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{c.name}</div>
                        <div className="text-xs text-muted-foreground num">{c.phone ?? ""}</div>
                      </div>
                      <div className={`text-sm font-bold num ${c.totalDebt > 0 ? "text-destructive" : "text-success"}`}>{money(c.totalDebt)}</div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          }
        </div>

        <div className="lg:col-span-2 card-surface p-5">
          {selected ? (
            <>
              <div className="flex items-start justify-between mb-4">
                <div>
                  <div className="text-xl font-bold">{selected.name}</div>
                  <div className="text-sm text-muted-foreground num">{selected.phone}</div>
                  <div className="mt-2 text-sm">{t("debts.totalDebt")}: <span className="font-bold num text-destructive">{money(selected.totalDebt)}</span></div>
                </div>
                <AnimatedButton variant="flip" doneLabel={t("debts.recordPayment")} onClick={() => setOpenPay(true)} disabled={selected.totalDebt <= 0}>{t("debts.recordPayment")}</AnimatedButton>
              </div>
              <div>
                <div className="font-semibold text-sm mb-2">{t("debts.history")}</div>
                {history.length === 0 ? <EmptyState title={t("common.empty")} /> : (
                  <ul className="divide-y">
                    {history.map((h) => (
                      <li key={h.id} className="py-3 flex items-center gap-3">
                        <div className={`h-9 w-9 rounded-lg flex items-center justify-center ${h.type === "charge" ? "bg-destructive/15 text-destructive" : "bg-success/15 text-success"}`}>
                          {h.type === "charge" ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownLeft className="h-4 w-4" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">{h.type === "charge" ? t("debts.charge") : t("debts.payment")}</div>
                          <div className="text-xs text-muted-foreground num">{formatDateTime(h.createdAt, locale)}</div>
                        </div>
                        <div className={`font-semibold num ${h.type === "charge" ? "text-destructive" : "text-success"}`}>
                          {h.type === "charge" ? "+" : "−"} {money(h.amount)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-muted-foreground p-12 text-center">
              {t("debts.selectHint")}
            </div>
          )}
        </div>
      </div>

      <AddCustomerDialog open={openAdd} onClose={() => setOpenAdd(false)} onSubmit={(d) => createMut.mutate(d)} />
      <PayDialog open={openPay} customer={selected} onClose={() => setOpenPay(false)} onSubmit={(amt) => selected && payMut.mutate({ id: selected.id, amount: amt })} />
    </PageContainer>
  );
}

function AddCustomerDialog({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (d: { name: string; phone?: string }) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("debts.addCustomer")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label className="mb-1.5 block">{t("common.name")}</Label><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><Label className="mb-1.5 block">{t("common.phone")}</Label><Input value={phone} onChange={(e) => setPhone(e.target.value)} className="num" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!name.trim()} onClick={() => { onSubmit({ name: name.trim(), phone: phone.trim() || undefined }); setName(""); setPhone(""); }}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PayDialog({ open, customer, onClose, onSubmit }: { open: boolean; customer: Customer | null; onClose: () => void; onSubmit: (amt: number) => void }) {
  const { t } = useI18n();
  const money = useMoney();
  const [amt, setAmt] = useState(0);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("debts.recordPayment")}</DialogTitle></DialogHeader>
        {customer && (
          <div className="space-y-4">
            <div className="card-surface p-3 text-sm flex items-center justify-between">
              <span className="text-muted-foreground">{t("debts.totalDebt")}</span>
              <span className="font-semibold num text-destructive">{money(customer.totalDebt)}</span>
            </div>
            <div><Label className="mb-1.5 block">{t("common.amount")}</Label><Input type="text" inputMode="decimal" autoFocus value={amt || ""} onChange={(e) => setAmt(parseLocalizedNumber(e.target.value) || 0)} className="text-end num h-12 text-lg" /></div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={amt <= 0 || Boolean(customer && amt > customer.totalDebt)} onClick={() => { onSubmit(amt); setAmt(0); }}>{t("common.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
