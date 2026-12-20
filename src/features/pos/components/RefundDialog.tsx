import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Coins, CreditCard, UserCheck, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Order, PaymentMethod, ReturnDisposition, ReturnMode, ReturnReasonCode } from "@/types";
import { normalizeNumericInput } from "@/utils/numbers";
import type { CreateRefundInput } from "@/services/api/orders";
import { refundPreviewCents } from "../utils/refundPreview";
import { toast } from "sonner";

interface RefundDialogProps {
  order: Order | null;
  open: boolean;
  onClose: () => void;
  sessionId?: string;
  cashierId: string;
  onSubmit: (input: CreateRefundInput) => void;
  submitting?: boolean;
}

export function RefundDialog({ order, open, onClose, sessionId, cashierId, onSubmit, submitting }: RefundDialogProps) {
  const { t } = useI18n();
  const money = useMoney();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reason, setReason] = useState("");
  const [reasonCode, setReasonCode] = useState<ReturnReasonCode>("changed_mind");
  const [mode, setMode] = useState<ReturnMode>("refund");
  const [exchangeOrderId, setExchangeOrderId] = useState("");
  const [dispositions, setDispositions] = useState<Record<string, ReturnDisposition>>({});
  const [refundCustomerId, setRefundCustomerId] = useState("");

  const { data: alreadyMap = {}, isSuccess, isFetching, isError, refetch } = useQuery({
    queryKey: ["orders", "refundedByItem", order?.id],
    queryFn: () => (order ? api.orders.refundedByItem(order.id) : Promise.resolve({} as Record<string, number>)),
    enabled: !!order && open,
  });
  const { data: exchangeCandidates = [] } = useQuery({
    queryKey: ["orders", "exchange-candidates"],
    queryFn: () => api.orders.list({ today: false }),
    enabled: !!order && open && mode === "exchange",
    select: (orders) => orders.filter((candidate) =>
      candidate.id !== order?.id
      && candidate.status === "completed"
      && !candidate.refundOfOrderId
      && !candidate.exchangeOrderId
    ),
  });
  const { data: customers = [] } = useQuery({
    queryKey: ["customers", "refund"],
    queryFn: () => api.customerDebts.listCustomers(),
    enabled: open && (method === "debt" || method === "store_credit"),
  });

  useEffect(() => {
    if (open && order) {
      setQuantities(Object.fromEntries(order.items.map((it) => [it.id, 0])));
      setReason("");
      setReasonCode("changed_mind");
      setMode("refund");
      setExchangeOrderId("");
      setDispositions(Object.fromEntries(order.items.map((it) => [it.id, "restock"])));
      setRefundCustomerId(order.customerId ?? "");
      const dominant = order.payments[0]?.method ?? "cash";
      setMethod(dominant);
    }
  }, [open, order]);

  const preview = useMemo(() => order ? refundPreviewCents(order, quantities) : null, [order, quantities]);
  const staleQuantity = order?.items.some(it =>
    Math.round((quantities[it.id] ?? 0) * 1000) + Math.round((alreadyMap[it.id] ?? 0) * 1000) > Math.round(it.quantity * 1000)
  );
  const ready = isSuccess && !isFetching && !staleQuantity && preview !== null;

  const totalSelected = Object.values(quantities).reduce((s, q) => s + q, 0);

  const submit = () => {
    if (!order || !ready || !preview || submitting) return;
    if (totalSelected === 0) {
      toast.error(t("orders.refundDialog.empty"));
      return;
    }
    if (!sessionId) {
      toast.error(t("orders.refundDialog.requireSession"));
      return;
    }
    if (mode === "exchange" && !exchangeOrderId) {
      toast.error(t("orders.refundDialog.exchangeRequired"));
      return;
    }
    if ((method === "debt" || method === "store_credit") && !refundCustomerId) {
      toast.error(t("orders.refundDialog.customerRequired"));
      return;
    }
    const lines = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([orderItemId, quantity]) => ({
        orderItemId,
        quantity,
        disposition: dispositions[orderItemId] ?? "restock",
      }));

    onSubmit({
      originalOrderId: order.id,
      cashierId,
      cashSessionId: sessionId ?? "",
      lines,
      refundMethod: method,
      customerId: refundCustomerId || order.customerId,
      reasonCode,
      mode,
      exchangeOrderId: mode === "exchange" ? exchangeOrderId : undefined,
      reason: reason.trim() || undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("orders.refundDialog.title")} · <span className="num">{order?.receiptNumber}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="text-sm text-muted-foreground">{t("orders.refundDialog.selectItems")}</div>

          <div className="rounded-xl border divide-y max-h-[40vh] overflow-y-auto scroll-soft">
            {order?.items.map((it) => {
              const already = alreadyMap[it.id] || 0;
              const remaining = Math.max(0, Math.round((it.quantity - already) * 1000) / 1000);
              const qty = quantities[it.id] ?? 0;
              const modSummary = it.modifiers.map((m) => m.name).join(", ");
              return (
                <div key={it.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{it.name}</div>
                    <div className="text-xs text-muted-foreground num">
                      {money(it.unitPrice)} · {t("orders.refundDialog.original")}: {it.quantity}
                      {already > 0 && (
                        <> · {t("orders.refundDialog.alreadyRefunded")}: {already}</>
                      )}
                      <> · {t("orders.refundDialog.remaining")}: {remaining}</>
                    </div>
                    {modSummary && <div className="text-xs text-muted-foreground truncate">— {modSummary}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="icon"
                      variant="outline"
                      className="h-9 w-9"
                      disabled={qty <= 0}
                      onClick={() => setQuantities((p) => ({ ...p, [it.id]: Math.max(0, qty - 1) }))}
                    >−</Button>
                    <Input
                      className="h-9 w-14 text-center num"
                      value={qty}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(remaining, Number(normalizeNumericInput(e.target.value)) || 0));
                        setQuantities((p) => ({ ...p, [it.id]: v }));
                      }}
                      disabled={remaining === 0}
                    />
                    <Button
                      size="icon"
                      variant="outline"
                      className="h-9 w-9"
                      disabled={qty >= remaining}
                      onClick={() => setQuantities((p) => ({ ...p, [it.id]: Math.min(remaining, qty + 1) }))}
                    >+</Button>
                    <span className="text-xs text-muted-foreground num w-10 text-end">/ {remaining}</span>
                  </div>
                  <Select
                    value={dispositions[it.id] ?? "restock"}
                    onValueChange={(value) => setDispositions((current) => ({ ...current, [it.id]: value as ReturnDisposition }))}
                    disabled={qty <= 0}
                  >
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(["restock", "damaged", "waste", "no_restock"] as const).map((value) => (
                        <SelectItem key={value} value={value}>{t(`orders.return.disposition.${value}`)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-sm font-semibold mb-2 block">{t("orders.return.reasonCode")}</Label>
              <Select value={reasonCode} onValueChange={(value) => setReasonCode(value as ReturnReasonCode)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(["changed_mind", "wrong_item", "damaged", "defective", "quality", "other"] as const).map((value) => (
                    <SelectItem key={value} value={value}>{t(`orders.return.reason.${value}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-sm font-semibold mb-2 block">{t("orders.return.mode")}</Label>
              <div className="grid grid-cols-2 gap-2">
                <MethodTile active={mode === "refund"} onClick={() => { setMode("refund"); setExchangeOrderId(""); }} icon={<Coins className="h-4 w-4" />} label={t("orders.return.mode.refund")} />
                <MethodTile active={mode === "exchange"} onClick={() => setMode("exchange")} icon={<ArrowLeftRight className="h-4 w-4" />} label={t("orders.return.mode.exchange")} />
              </div>
            </div>
          </div>

          {mode === "exchange" && (
            <div>
              <Label className="text-sm font-semibold mb-2 block">{t("orders.return.replacementReceipt")}</Label>
              <Select value={exchangeOrderId} onValueChange={setExchangeOrderId}>
                <SelectTrigger><SelectValue placeholder={t("orders.return.replacementPlaceholder")} /></SelectTrigger>
                <SelectContent>
                  {exchangeCandidates.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      <span className="num">{candidate.receiptNumber}</span> · {money(candidate.total)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1.5 text-xs text-muted-foreground">{t("orders.return.exchangeHint")}</p>
            </div>
          )}

          <div>
            <Label className="text-sm font-semibold mb-2 block">{t("orders.refundDialog.refundMethod")}</Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <MethodTile active={method === "cash"} onClick={() => setMethod("cash")} icon={<Coins className="h-4 w-4" />} label={t("pos.cash")} />
              <MethodTile active={method === "card"} onClick={() => setMethod("card")} icon={<CreditCard className="h-4 w-4" />} label={t("pos.card")} />
              <MethodTile active={method === "debt"} onClick={() => setMethod("debt")} icon={<UserCheck className="h-4 w-4" />} label={t("pos.debt")} />
              <MethodTile active={method === "store_credit"} onClick={() => setMethod("store_credit")} icon={<WalletCards className="h-4 w-4" />} label={t("pos.store_credit")} />
            </div>
          </div>

          {(method === "debt" || method === "store_credit") && (
            <div>
              <Label className="text-sm font-semibold mb-2 block">{t("orders.refundDialog.creditCustomer")}</Label>
              <Select value={refundCustomerId} onValueChange={setRefundCustomerId}>
                <SelectTrigger><SelectValue placeholder={t("pos.selectCustomer")} /></SelectTrigger>
                <SelectContent>
                  {customers.map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <div>
            <Label className="text-sm font-semibold mb-2 block">{t("orders.refundDialog.reason")}</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("orders.refundDialog.reasonPh")}
              rows={2}
            />
          </div>

          {isError && <Button type="button" onClick={() => void refetch()}>{t("orders.refundDialog.reload")}</Button>}
          {(!isError && (preview === null || staleQuantity || (totalSelected > 0 && preview === 0))) &&
            <p role="alert">{t("orders.refundDialog.verify")}</p>}
          <div className="rounded-xl border bg-muted/40 p-3 flex items-center justify-between">
            <span className="text-sm font-semibold">{t("orders.refundDialog.refundTotal")}</span>
            <span className="text-lg font-bold text-destructive num">{ready && preview !== null ? "− " + money(preview / 100) : "—"}</span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton variant="warp" danger onClick={submit} disabled={submitting || !ready || !preview || totalSelected === 0}>
            {t("orders.refundDialog.confirm")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MethodTile({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-12 rounded-xl border text-xs font-semibold flex flex-col items-center justify-center gap-1 transition-all ${
        active ? "border-primary bg-primary-soft text-primary" : "bg-card hover:border-primary/50"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
