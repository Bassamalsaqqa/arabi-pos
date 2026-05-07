import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Printer, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Order, OrderStatus } from "@/types";
import { ReceiptDialog } from "@/features/pos/components/ReceiptDialog";
import { RefundDialog } from "@/features/pos/components/RefundDialog";

const statusTone: Record<OrderStatus, string> = {
  completed: "bg-success/15 text-success",
  refunded: "bg-destructive/15 text-destructive",
  partially_refunded: "bg-accent-soft text-accent",
  held: "bg-muted text-muted-foreground",
  voided: "bg-muted text-muted-foreground",
};

export default function OrdersPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { user } = useAuth();
  const qc = useQueryClient();

  const [filter, setFilter] = useState<"today" | "all">("today");
  const [search, setSearch] = useState("");
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [refundOrder, setRefundOrder] = useState<Order | null>(null);
  const [voidOrder, setVoidOrder] = useState<Order | null>(null);
  const [voidReason, setVoidReason] = useState("");

  const { data: orders = [] } = useQuery({
    queryKey: ["orders", filter, search],
    queryFn: () => api.orders.list({ today: filter === "today", search }),
  });
  const { data: session } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });

  const orderMap = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);

  const refundMut = useMutation({
    mutationFn: api.orders.refund,
    onSuccess: (refund) => {
      qc.invalidateQueries();
      toast.success(t("orders.refundDialog.successful"));
      setRefundOrder(null);
      setReceiptOrder(refund);
    },
    onError: (e: unknown) => toast.error(String(e instanceof Error ? e.message : e)),
  });

  const voidMut = useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason: string }) =>
      api.orders.voidCompleted({ orderId, reason, userId: user?.id }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      toast.success(t("orders.void.success"));
      setVoidOrder(null);
      setVoidReason("");
    },
    onError: (e: unknown) => toast.error(String(e instanceof Error ? e.message : e)),
  });

  return (
    <PageContainer>
      <PageHeader title={t("orders.title")} subtitle={t("orders.subtitle")} />

      <div className="card-elevated p-4 mb-4 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as "today" | "all")}>
          <TabsList>
            <TabsTrigger value="today">{t("orders.filter.today")}</TabsTrigger>
            <TabsTrigger value="all">{t("orders.filter.all")}</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative flex-1 max-w-md">
          <Search className="absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("orders.searchPlaceholder")}
            className="ps-9 h-10"
          />
        </div>
      </div>

      {orders.length === 0 ? (
        <EmptyState title={t("common.empty")} />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto scroll-soft">
            <table className="w-full text-sm min-w-[760px]">
              <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="text-start p-3">{t("orders.column.receipt")}</th>
                  <th className="text-start p-3">{t("orders.column.date")}</th>
                  <th className="text-end p-3">{t("orders.column.items")}</th>
                  <th className="text-start p-3">{t("orders.column.method")}</th>
                  <th className="text-end p-3">{t("orders.column.total")}</th>
                  <th className="text-start p-3">{t("orders.column.status")}</th>
                  <th className="text-end p-3">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {orders.map((o) => {
                  const isRefund = !!o.refundOfOrderId;
                  const itemQty = o.items.reduce((s, it) => s + Math.abs(it.quantity), 0);
                  const methods = Array.from(new Set(o.payments.map((p) => t(`pos.${p.method}` as "pos.cash"))));
                  return (
                    <tr key={o.id} className="hover:bg-muted/30">
                      <td className="p-3 num font-semibold">
                        {o.receiptNumber}
                        {isRefund && <span className="ms-2 text-xs text-destructive">↩</span>}
                      </td>
                      <td className="p-3 num text-muted-foreground">{formatDateTime(o.createdAt, locale)}</td>
                      <td className="p-3 text-end num">{itemQty}</td>
                      <td className="p-3 text-muted-foreground">{methods.join(" + ")}</td>
                      <td className={`p-3 text-end font-bold num ${isRefund ? "text-destructive" : ""}`}>
                        {isRefund ? `- ${money(Math.abs(o.total))}` : money(o.total)}
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex items-center px-2 py-1 rounded-md text-xs font-medium ${statusTone[o.status]}`}>
                          {t(`orders.status.${o.status}` as "orders.status.completed")}
                        </span>
                      </td>
                      <td className="p-3 text-end">
                        <div className="inline-flex items-center gap-1">
                          <Button size="sm" variant="ghost" className="gap-1" onClick={() => setReceiptOrder(o)} title={t("orders.viewReceipt")}>
                            <Printer className="h-4 w-4" />
                            <span className="hidden md:inline">{t("orders.viewReceipt")}</span>
                          </Button>
                          {!isRefund && o.status !== "refunded" && o.status !== "voided" && (
                            <Button size="sm" variant="ghost" className="gap-1 text-accent hover:text-accent" onClick={() => setRefundOrder(o)}>
                              <RotateCcw className="h-4 w-4" />
                              <span className="hidden md:inline">{t("orders.refund")}</span>
                            </Button>
                          )}
                          {!isRefund && o.status === "completed" && (
                            <Button size="sm" variant="ghost" className="gap-1 text-destructive hover:text-destructive" onClick={() => setVoidOrder(o)}>
                              <Ban className="h-4 w-4" />
                              <span className="hidden md:inline">{t("orders.void")}</span>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ReceiptDialog
        order={receiptOrder}
        open={!!receiptOrder}
        onClose={() => setReceiptOrder(null)}
        originalReceiptNumber={receiptOrder?.refundOfOrderId ? orderMap.get(receiptOrder.refundOfOrderId)?.receiptNumber : undefined}
      />

      <RefundDialog
        order={refundOrder}
        open={!!refundOrder}
        onClose={() => setRefundOrder(null)}
        sessionId={session?.id}
        cashierId={user?.id ?? "u_2"}
        onSubmit={(input) => refundMut.mutate(input)}
        submitting={refundMut.isPending}
      />

      <AlertDialog open={!!voidOrder} onOpenChange={(o) => { if (!o) { setVoidOrder(null); setVoidReason(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("orders.void.title")} · <span className="num">{voidOrder?.receiptNumber}</span></AlertDialogTitle>
            <AlertDialogDescription>{t("orders.void.hint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div>
            <label className="text-sm font-medium mb-1.5 block">{t("orders.void.reason")}</label>
            <Textarea value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder={t("orders.void.reason")} rows={3} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                if (!voidReason.trim()) { toast.error(t("orders.void.reasonRequired")); return; }
                if (voidOrder) voidMut.mutate({ orderId: voidOrder.id, reason: voidReason.trim() });
              }}
            >
              {t("orders.void.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageContainer>
  );
}
