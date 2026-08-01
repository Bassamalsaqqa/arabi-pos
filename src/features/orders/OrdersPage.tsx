import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Printer, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { Money } from "@/components/Money";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Order, OrderStatus } from "@/types";
import { ReceiptDialog } from "@/features/pos/components/ReceiptDialog";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import type { CreateRefundInput } from "@/services/api/orders";
import type { ApprovalAction } from "@/types";

const statusTone: Record<OrderStatus, StatusPillTone> = {
  completed: "success",
  refunded: "danger",
  partially_refunded: "warning",
  held: "neutral",
  voided: "danger",
};

export default function OrdersPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { user, abilities } = useAuth();
  const { store } = useStore();
  const qc = useQueryClient();

  const [filter, setFilter] = useState<"today" | "all">("today");
  const [search, setSearch] = useState("");
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [refundOrder, setRefundOrder] = useState<Order | null>(null);
  const [voidOrder, setVoidOrder] = useState<Order | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [approvalAction, setApprovalAction] = useState<ApprovalAction | null>(null);
  const [pendingRefund, setPendingRefund] = useState<CreateRefundInput | null>(null);
  const [pendingVoid, setPendingVoid] = useState<{ orderId: string; reason: string } | null>(null);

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
    mutationFn: ({ orderId, reason, approvalToken }: { orderId: string; reason: string; approvalToken?: string }) =>
      api.orders.voidCompleted({ orderId, reason, userId: user?.id, approvalToken }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      toast.success(t("orders.void.success"));
      setVoidOrder(null);
      setVoidReason("");
    },
    onError: (e: unknown) => toast.error(String(e instanceof Error ? e.message : e)),
  });

  const requiresApproval = (ability: "pos.refund" | "pos.void") =>
    !abilities.includes("*")
    && !abilities.includes(ability)
    && store?.settings?.operations.permissionMode === "manager_pin_optional";

  const requestRefund = (input: CreateRefundInput) => {
    if (requiresApproval("pos.refund")) {
      setPendingRefund(input);
      setRefundOrder(null);
      setApprovalAction("pos.refund");
    } else {
      refundMut.mutate(input);
    }
  };

  const requestVoid = (input: { orderId: string; reason: string }) => {
    if (requiresApproval("pos.void")) {
      setPendingVoid(input);
      setVoidOrder(null);
      setApprovalAction("pos.void");
    } else {
      voidMut.mutate(input);
    }
  };

  return (
    <PageContainer>
      <PageHeader eyebrow={t("nav.group.workspace")} title={t("orders.title")} subtitle={t("orders.subtitle")} />

      <div className="surface-panel p-3 mb-4 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as "today" | "all")}>
          <TabsList>
            <TabsTrigger value="today" className="data-[state=active]:bg-primary-soft data-[state=active]:text-primary">{t("orders.filter.today")}</TabsTrigger>
            <TabsTrigger value="all" className="data-[state=active]:bg-primary-soft data-[state=active]:text-primary">{t("orders.filter.all")}</TabsTrigger>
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
        <EmptyState title={t("common.empty")} icon={<Printer className="h-5 w-5" />} />
      ) : (
        <div className="surface-panel overflow-hidden">
          <div className="overflow-x-auto scroll-soft">
            <table className="data-table min-w-[760px]">
              <thead>
                <tr>
                  <th>{t("orders.column.receipt")}</th>
                  <th>{t("orders.column.date")}</th>
                  <th className="!text-end">{t("orders.column.items")}</th>
                  <th>{t("orders.column.method")}</th>
                  <th className="!text-end">{t("orders.column.total")}</th>
                  <th>{t("orders.column.status")}</th>
                  <th className="!text-end">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => {
                  const isRefund = !!o.refundOfOrderId;
                  const itemQty = o.items.reduce((s, it) => s + Math.abs(it.quantity), 0);
                  const methods = Array.from(new Set(o.payments.map((p) => t(`pos.${p.method}` as "pos.cash"))));
                  return (
                    <tr key={o.id}>
                      <td className="num font-semibold">
                        {o.receiptNumber}
                        {isRefund && <span className="ms-2 text-xs text-destructive">↩</span>}
                      </td>
                      <td className="num text-muted-foreground">{formatDateTime(o.createdAt, locale)}</td>
                      <td className="text-end num">{itemQty}</td>
                      <td className="text-muted-foreground">{methods.join(" + ")}</td>
                      <td className="text-end">
                        <Money value={o.total} variant="pill" signed={isRefund} className={isRefund ? "text-destructive" : ""} />
                      </td>
                      <td>
                        <StatusPill tone={statusTone[o.status]}>
                          {t(`orders.status.${o.status}` as "orders.status.completed")}
                        </StatusPill>
                      </td>
                      <td className="text-end">
                        <div className="inline-flex items-center gap-1">
                          <Button size="sm" variant="ghost" className="gap-1 h-8 rounded-lg" onClick={() => setReceiptOrder(o)} title={t("orders.viewReceipt")}>
                            <Printer className="h-4 w-4" />
                            <span className="hidden md:inline">{t("orders.viewReceipt")}</span>
                          </Button>
                          {!isRefund && o.status !== "refunded" && o.status !== "voided" && (
                            <Button size="sm" variant="ghost" className="gap-1 h-8 rounded-lg text-[hsl(var(--warning))] hover:bg-[hsl(var(--warning-soft))]" onClick={() => setRefundOrder(o)}>
                              <RotateCcw className="h-4 w-4" />
                              <span className="hidden md:inline">{t("orders.refund")}</span>
                            </Button>
                          )}
                          {!isRefund && o.status === "completed" && (
                            <Button size="sm" variant="ghost" className="gap-1 h-8 rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setVoidOrder(o)}>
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
        isReprint
        onRecordReprint={async (input) => {
          if (!receiptOrder) return;
          try {
            await api.orders.recordReprint(receiptOrder.id, input);
            toast.success(t("receipt.reprintRecorded"));
          } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
            throw error;
          }
        }}
        onClose={() => setReceiptOrder(null)}
        originalReceiptNumber={receiptOrder?.refundOfOrderId ? orderMap.get(receiptOrder.refundOfOrderId)?.receiptNumber : undefined}
      />

      <RefundDialog
        order={refundOrder}
        open={!!refundOrder}
        onClose={() => setRefundOrder(null)}
        sessionId={session?.id}
        cashierId={user?.id ?? "u_2"}
        onSubmit={requestRefund}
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
                if (voidOrder) requestVoid({ orderId: voidOrder.id, reason: voidReason.trim() });
              }}
            >
              {t("orders.void.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ManagerApprovalDialog
        action={approvalAction ?? "pos.refund"}
        open={approvalAction !== null}
        onClose={() => {
          setApprovalAction(null);
          setPendingRefund(null);
          setPendingVoid(null);
        }}
        onApproved={(grant) => {
          if (grant.action === "pos.refund" && pendingRefund) {
            refundMut.mutate({ ...pendingRefund, approvalToken: grant.token });
          }
          if (grant.action === "pos.void" && pendingVoid) {
            voidMut.mutate({ ...pendingVoid, approvalToken: grant.token });
          }
          setApprovalAction(null);
          setPendingRefund(null);
          setPendingVoid(null);
        }}
      />
    </PageContainer>
  );
}
