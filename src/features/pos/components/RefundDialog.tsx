import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Coins, CreditCard, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Order, PaymentMethod } from "@/types";
import type { CreateRefundInput } from "@/services/api/orders";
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

  const { data: alreadyMap = {} } = useQuery({
    queryKey: ["orders", "refundedByItem", order?.id],
    queryFn: () => (order ? api.orders.refundedByItem(order.id) : Promise.resolve({} as Record<string, number>)),
    enabled: !!order && open,
  });

  useEffect(() => {
    if (open && order) {
      setQuantities(Object.fromEntries(order.items.map((it) => [it.id, 0])));
      setReason("");
      const dominant = order.payments[0]?.method ?? "cash";
      setMethod(dominant);
    }
  }, [open, order]);

  const refundTotal = useMemo(() => {
    if (!order) return 0;
    return order.items.reduce((sum, it) => {
      const qty = quantities[it.id] || 0;
      const unit = it.unitPrice + it.modifiers.reduce((s, m) => s + m.priceDelta, 0);
      return sum + unit * qty;
    }, 0);
  }, [order, quantities]);

  const totalSelected = Object.values(quantities).reduce((s, q) => s + q, 0);

  const submit = () => {
    if (!order) return;
    if (totalSelected === 0) {
      toast.error(t("orders.refundDialog.empty"));
      return;
    }
    if (method === "cash" && !sessionId) {
      toast.error(t("orders.refundDialog.requireSession"));
      return;
    }
    const lines = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));

    onSubmit({
      originalOrderId: order.id,
      cashierId,
      cashSessionId: sessionId ?? "",
      lines,
      refundMethod: method as "cash" | "card" | "debt",
      customerId: order.customerId,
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
              const remaining = Math.max(0, it.quantity - already);
              const qty = quantities[it.id] ?? 0;
              const modSummary = it.modifiers.map((m) => m.name).join(", ");
              return (
                <div key={it.id} className="p-3 flex items-center justify-between gap-3">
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
                        const v = Math.max(0, Math.min(remaining, Number(e.target.value) || 0));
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
                </div>
              );
            })}
          </div>

          <div>
            <Label className="text-sm font-semibold mb-2 block">{t("orders.refundDialog.refundMethod")}</Label>
            <div className="grid grid-cols-3 gap-2">
              <MethodTile active={method === "cash"} onClick={() => setMethod("cash")} icon={<Coins className="h-4 w-4" />} label={t("pos.cash")} />
              <MethodTile active={method === "card"} onClick={() => setMethod("card")} icon={<CreditCard className="h-4 w-4" />} label={t("pos.card")} />
              <MethodTile active={method === "debt"} onClick={() => setMethod("debt")} icon={<UserCheck className="h-4 w-4" />} label={t("pos.debt")} />
            </div>
          </div>

          <div>
            <Label className="text-sm font-semibold mb-2 block">{t("orders.refundDialog.reason")}</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("orders.refundDialog.reasonPh")}
              rows={2}
            />
          </div>

          <div className="rounded-xl border bg-muted/40 p-3 flex items-center justify-between">
            <span className="text-sm font-semibold">{t("orders.refundDialog.refundTotal")}</span>
            <span className="text-lg font-bold text-destructive num">- {money(refundTotal)}</span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton variant="warp" danger onClick={submit} disabled={submitting || totalSelected === 0}>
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
