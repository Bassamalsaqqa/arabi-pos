import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader, StatTile, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Wallet, Coins, CreditCard, Receipt, TrendingUp, AlertCircle, CheckCircle2, ArrowRightLeft } from "lucide-react";
import { toast } from "sonner";
import { parseLocalizedNumber } from "@/utils/numbers";
import { createClientId } from "@/utils/runtime";
import { DrawerEventDialog, type DrawerEventDraft } from "./components/DrawerEventDialog";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import type { ApprovalGrant } from "@/types";
import { useStore } from "@/app/StoreProvider";
import { ShiftReportDialog } from "./components/ShiftReportDialog";

export default function CashSessionsPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { user } = useAuth();
  const { store } = useStore();
  const qc = useQueryClient();
  const { data: current } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const { data: list = [] } = useQuery({ queryKey: ["sessions"], queryFn: () => api.cashSessions.list() });
  const { data: stats } = useQuery({
    queryKey: ["session", "stats", current?.id],
    queryFn: () => current ? api.cashSessions.stats(current.id) : Promise.resolve(null),
    enabled: !!current,
  });

  const [openOpen, setOpenOpen] = useState(false);
  const [openClose, setOpenClose] = useState(false);
  const [openMovement, setOpenMovement] = useState(false);
  const [pendingMovement, setPendingMovement] = useState<DrawerEventDraft | null>(null);
  const [pendingClose, setPendingClose] = useState<{
    closingAmount?: number;
    denominations?: Array<{ value: number; count: number }>;
    varianceReason?: string;
    notes?: string;
  } | null>(null);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [reportSessionId, setReportSessionId] = useState<string | null>(null);
  const { data: shiftReport = null } = useQuery({
    queryKey: ["session", "report", reportSessionId],
    queryFn: () => api.cashSessions.report(reportSessionId!),
    enabled: reportSessionId !== null,
  });

  const openMut = useMutation({
    mutationFn: ({ openingFloat, notes }: { openingFloat: number; notes?: string }) =>
      api.cashSessions.open({ openingFloat, openedByUserId: user?.id ?? "u_2", notes }),
    onSuccess: () => { qc.invalidateQueries(); toast.success(t("session.opened")); setOpenOpen(false); },
  });
  const closeMut = useMutation({
    mutationFn: ({ closingAmount, denominations, varianceReason, notes, approvalToken }: { closingAmount?: number; denominations?: Array<{ value: number; count: number }>; varianceReason?: string; notes?: string; approvalToken?: string }) =>
      api.cashSessions.close(current!.id, { closingAmount, denominations, varianceReason, notes, approvalToken }),
    onSuccess: () => { qc.invalidateQueries(); toast.success(t("session.closed")); setOpenClose(false); },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });
  const movementMut = useMutation({
    mutationFn: ({ draft, approvalToken }: { draft: DrawerEventDraft; approvalToken?: string }) =>
      api.cashSessions.addEvent(current!.id, {
        ...draft,
        idempotencyKey: createClientId(),
        approvalToken,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["session"] });
      toast.success(locale === "ar" ? "تم تسجيل الحركة النقدية" : "Cash movement recorded");
      setOpenMovement(false);
      setPendingMovement(null);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });

  const submitMovement = (draft: DrawerEventDraft) => {
    if (user?.role === "cashier") {
      setPendingMovement(draft);
      setApprovalOpen(true);
      return;
    }
    movementMut.mutate({ draft });
  };

  const approveMovement = (grant: ApprovalGrant) => {
    if (pendingMovement) movementMut.mutate({ draft: pendingMovement, approvalToken: grant.token });
    if (pendingClose) closeMut.mutate({ ...pendingClose, approvalToken: grant.token });
    setApprovalOpen(false);
    setPendingMovement(null);
    setPendingClose(null);
  };

  const submitClose = (
    closingAmount: number | undefined,
    denominations: Array<{ value: number; count: number }> | undefined,
    varianceReason?: string,
    notes?: string,
  ) => {
    const counted = denominations
      ? denominations.reduce((sum, row) => sum + row.value * row.count, 0)
      : closingAmount ?? 0;
    const threshold = store?.settings?.cashControl?.varianceApprovalThreshold ?? 5;
    const requiresApproval = user?.role === "cashier"
      && ((stats?.blindClose ?? false) || Math.abs(counted - (stats?.expectedCash ?? counted)) > threshold);
    const payload = { closingAmount, denominations, varianceReason, notes };
    if (requiresApproval) {
      setPendingClose(payload);
      setApprovalOpen(true);
      return;
    }
    closeMut.mutate(payload);
  };

  const past = list.filter((s) => s.status === "closed");

  return (
    <PageContainer>
      <PageHeader title={t("nav.cashSessions")} />

      {current ? (
        <div className="card-elevated p-6 mb-6 border-s-4 border-s-success">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
            <div>
              <div className="text-xs uppercase tracking-wide text-success font-semibold">{t("dashboard.openSession")}</div>
              <div className="text-lg font-bold mt-1">
                {t("session.openedAt")}: <span className="num">{formatDateTime(current.openedAt, locale)}</span>
              </div>
              <div className="text-sm text-muted-foreground">
                {t("session.openingFloat")}: <span className="num">{money(current.openingFloat)}</span>
              </div>
            </div>
            <AnimatedButton variant="warp" size="lg" danger doneLabel={t("session.close")} onClick={() => setOpenClose(true)}>{t("session.close")}</AnimatedButton>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" className="h-11" onClick={() => setOpenMovement(true)}>
              <ArrowRightLeft className="h-4 w-4" />
              {locale === "ar" ? "حركة نقدية" : "Cash movement"}
            </Button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label={t("session.cashSales")} value={money(stats?.cashSales ?? 0)} icon={<Coins className="h-4 w-4" />} tone="success" />
            <StatTile label={t("session.cardSales")} value={money(stats?.cardSales ?? 0)} icon={<CreditCard className="h-4 w-4" />} tone="info" />
            <StatTile label={t("session.expensesInSession")} value={money(stats?.expenses ?? 0)} icon={<Receipt className="h-4 w-4" />} tone="warning" />
            <StatTile
              label={t("session.expectedCash")}
              value={stats?.blindClose ? (locale === "ar" ? "مخفي" : "Hidden") : money(stats?.expectedCash ?? 0)}
              icon={<TrendingUp className="h-4 w-4" />}
            />
          </div>
        </div>
      ) : (
        <div className="card-elevated p-8 mb-6 text-center">
          <div className="h-14 w-14 rounded-2xl bg-primary-soft text-primary mx-auto flex items-center justify-center mb-3"><Wallet className="h-7 w-7" /></div>
          <h2 className="text-lg font-bold">{t("dashboard.noSession")}</h2>
          <p className="text-sm text-muted-foreground mb-4">{t("dashboard.startSession")}</p>
          <AnimatedButton variant="flip" size="lg" doneLabel={t("session.open")} onClick={() => setOpenOpen(true)}>{t("session.open")}</AnimatedButton>
        </div>
      )}

      <h2 className="text-lg font-bold mb-3">{t("session.history")}</h2>
      {past.length === 0 ? <EmptyState title={t("common.empty")} /> : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-start p-3">{t("session.openedAt")}</th>
                <th className="text-start p-3 hidden sm:table-cell">{t("session.closedAt")}</th>
                <th className="text-end p-3">{t("session.openingFloat")}</th>
                <th className="text-end p-3 hidden md:table-cell">{t("session.expectedCash")}</th>
                <th className="text-end p-3">{t("session.closingAmount")}</th>
                <th className="text-end p-3">{t("session.difference")}</th>
                <th className="p-3"><span className="sr-only">{locale === "ar" ? "الإجراءات" : "Actions"}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {past.map((s) => (
                <tr key={s.id}>
                  <td className="p-3 num">{formatDateTime(s.openedAt, locale)}</td>
                  <td className="p-3 num hidden sm:table-cell">{s.closedAt ? formatDateTime(s.closedAt, locale) : "—"}</td>
                  <td className="p-3 text-end num">{money(s.openingFloat)}</td>
                  <td className="p-3 text-end num hidden md:table-cell">{money(s.expectedCash ?? 0)}</td>
                  <td className="p-3 text-end font-semibold num">{money(s.closingAmount ?? 0)}</td>
                  <td className={`p-3 text-end font-semibold num ${(s.difference ?? 0) < 0 ? "text-destructive" : "text-success"}`}>{money(s.difference ?? 0)}</td>
                  <td className="p-2 text-end">
                    <Button variant="ghost" size="sm" onClick={() => setReportSessionId(s.id)}>
                      <Receipt className="h-4 w-4" />
                      {locale === "ar" ? "التقرير" : "Report"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <OpenDialog
        open={openOpen}
        onClose={() => setOpenOpen(false)}
        onSubmit={(openingFloat, notes) => openMut.mutate({ openingFloat, notes })}
        submitting={openMut.isPending}
      />
      <CloseDialog
        open={openClose}
        onClose={() => setOpenClose(false)}
        openingFloat={current?.openingFloat ?? 0}
        cashSales={stats?.cashSales ?? 0}
        sessionExpenses={stats?.expenses ?? 0}
        expected={stats?.expectedCash ?? null}
        blindClose={stats?.blindClose ?? false}
        denominationEnabled={store?.settings?.cashControl?.denominationCountEnabled ?? true}
        onSubmit={submitClose}
        submitting={closeMut.isPending}
      />
      <DrawerEventDialog
        open={openMovement}
        submitting={movementMut.isPending}
        onClose={() => setOpenMovement(false)}
        onSubmit={submitMovement}
      />
      <ManagerApprovalDialog
        action="cash.adjust"
        open={approvalOpen}
        onClose={() => { setApprovalOpen(false); setPendingMovement(null); setPendingClose(null); }}
        onApproved={approveMovement}
      />
      <ShiftReportDialog
        report={shiftReport}
        open={reportSessionId !== null}
        onClose={() => setReportSessionId(null)}
      />
    </PageContainer>
  );
}

function OpenDialog({
  open,
  onClose,
  onSubmit,
  submitting,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (openingFloat: number, notes?: string) => void;
  submitting?: boolean;
}) {
  const { t } = useI18n();
  const [v, setV] = useState(0);
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <div className="h-12 w-12 rounded-xl bg-primary-soft text-primary flex items-center justify-center mb-2">
            <Wallet className="h-6 w-6" />
          </div>
          <DialogTitle>{t("session.open")}</DialogTitle>
          <DialogDescription>{t("dashboard.startSession")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="opening-float-page" className="text-sm font-semibold">
              {t("session.openingFloat")} <span className="text-destructive">*</span>
            </Label>
            <Input
              id="opening-float-page"
              type="text"
              inputMode="decimal"
              autoFocus
              value={v || ""}
              onChange={(e) => setV(parseLocalizedNumber(e.target.value) || 0)}
              className="text-end num h-14 text-2xl font-bold"
              placeholder="0"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="opening-note-page" className="text-sm">
              {t("session.openNote")}{" "}
              <span className="text-xs text-muted-foreground font-normal">({t("common.optional")})</span>
            </Label>
            <Textarea
              id="opening-note-page"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("session.notePlaceholder")}
              rows={2}
              className="resize-none"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton
            variant="flip"
            doneLabel={t("session.open")}
            onClick={() => onSubmit(v, note.trim() || undefined)}
            disabled={submitting}
          >
            {t("session.open")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CloseDialog({
  open,
  onClose,
  onSubmit,
  openingFloat,
  cashSales,
  sessionExpenses,
  expected,
  blindClose,
  denominationEnabled,
  submitting,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (closingAmount: number | undefined, denominations: Array<{ value: number; count: number }> | undefined, varianceReason?: string, notes?: string) => void;
  openingFloat: number;
  cashSales: number;
  sessionExpenses: number;
  expected: number | null;
  blindClose: boolean;
  denominationEnabled: boolean;
  submitting?: boolean;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [v, setV] = useState(0);
  const [note, setNote] = useState("");
  const [varianceReason, setVarianceReason] = useState("");
  const [countMode, setCountMode] = useState<"amount" | "denominations">("amount");
  const [counts, setCounts] = useState<Record<string, number>>({});
  const counted = v;
  const denominationValues = [200, 100, 50, 20, 10, 5, 2, 1, 0.5];
  const denominationTotal = denominationValues.reduce((sum, value) => sum + value * (counts[String(value)] ?? 0), 0);
  const effectiveCounted = countMode === "denominations" ? denominationTotal : counted;
  const diff = expected === null ? 0 : effectiveCounted - expected;
  const hasCount = effectiveCounted > 0;
  const diffTone = !hasCount
    ? "text-muted-foreground"
    : Math.abs(diff) < 0.01
      ? "text-success"
      : diff > 0
        ? "text-info"
        : "text-accent";
  const diffLabel = !hasCount
    ? t("session.difference")
    : Math.abs(diff) < 0.01
      ? t("session.diffMatch")
      : diff > 0
        ? t("session.diffOver")
        : t("session.diffShort");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("session.close")}</DialogTitle>
          <DialogDescription>{t("session.summary")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-xl border bg-muted/30 p-3 text-sm space-y-2">
            <Row label={t("session.openingFloat")} value={money(openingFloat)} />
            <Row label={t("session.cashSales")} value={`+ ${money(cashSales)}`} valueClass="text-success" />
            <Row label={t("session.expensesInSession")} value={`- ${money(sessionExpenses)}`} valueClass="text-accent" />
            <div className="border-t pt-2 mt-1">
              <Row label={t("session.expectedCash")} value={blindClose ? (locale === "ar" ? "مخفي حتى الإغلاق" : "Hidden until close") : money(expected ?? 0)} bold />
            </div>
          </div>

          {denominationEnabled && (
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant={countMode === "amount" ? "default" : "outline"} onClick={() => setCountMode("amount")}>
                {locale === "ar" ? "إجمالي مباشر" : "Direct total"}
              </Button>
              <Button type="button" variant={countMode === "denominations" ? "default" : "outline"} onClick={() => setCountMode("denominations")}>
                {locale === "ar" ? "عد الفئات" : "Count denominations"}
              </Button>
            </div>
          )}

          {countMode === "amount" ? <div className="space-y-2">
            <Label htmlFor="closing-amount" className="text-sm font-semibold">
              {t("session.closingAmount")} <span className="text-destructive">*</span>
            </Label>
            <Input
              id="closing-amount"
              type="text"
              inputMode="decimal"
              autoFocus
              value={v || ""}
              onChange={(e) => setV(parseLocalizedNumber(e.target.value) || 0)}
              className="text-end num h-14 text-2xl font-bold"
              placeholder="0"
            />
          </div> : (
            <div className="grid grid-cols-3 gap-2">
              {denominationValues.map((value) => (
                <div key={value} className="space-y-1">
                  <Label htmlFor={`denomination-${value}`} className="num text-xs">{money(value)}</Label>
                  <Input
                    id={`denomination-${value}`}
                    value={counts[String(value)] || ""}
                    inputMode="numeric"
                    className="h-11 text-center num"
                    onChange={(event) => setCounts((current) => ({
                      ...current,
                      [String(value)]: Math.max(0, Math.floor(parseLocalizedNumber(event.target.value) || 0)),
                    }))}
                    placeholder="0"
                  />
                </div>
              ))}
              <div className="col-span-3 rounded-lg border bg-muted/30 p-3 text-end font-bold num">
                {locale === "ar" ? "المجموع: " : "Total: "}{money(denominationTotal)}
              </div>
            </div>
          )}

          {!blindClose && <div className="rounded-xl border bg-card p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {Math.abs(diff) < 0.01 && hasCount ? (
                <CheckCircle2 className="h-5 w-5 text-success shrink-0" />
              ) : (
                <AlertCircle className={`h-5 w-5 shrink-0 ${diffTone}`} />
              )}
              <span className="text-sm font-semibold truncate">{diffLabel}</span>
            </div>
            <span className={`font-bold num text-lg ${diffTone}`}>{money(hasCount ? Math.abs(diff) : 0)}</span>
          </div>}

          {!blindClose && hasCount && Math.abs(diff) >= 0.01 && (
            <div className="space-y-2">
              <Label htmlFor="variance-reason">{locale === "ar" ? "سبب فرق الصندوق" : "Variance reason"}</Label>
              <Textarea id="variance-reason" value={varianceReason} onChange={(event) => setVarianceReason(event.target.value)} rows={2} />
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="closing-note" className="text-sm">
              {t("session.closeNote")}{" "}
              <span className="text-xs text-muted-foreground font-normal">({t("common.optional")})</span>
            </Label>
            <Textarea
              id="closing-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("session.notePlaceholder")}
              rows={2}
              className="resize-none"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton
            variant="warp"
            danger
            doneLabel={t("session.close")}
            onClick={() => onSubmit(
              countMode === "amount" ? v : undefined,
              countMode === "denominations"
                ? denominationValues.map((value) => ({ value, count: counts[String(value)] ?? 0 }))
                : undefined,
              blindClose ? "blind_close_count" : varianceReason.trim() || undefined,
              note.trim() || undefined,
            )}
            disabled={submitting || !hasCount || (!blindClose && Math.abs(diff) >= 0.01 && !varianceReason.trim())}
          >
            {t("session.close")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, valueClass, bold }: { label: string; value: string; valueClass?: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={`text-muted-foreground ${bold ? "text-foreground font-semibold" : ""}`}>{label}</span>
      <span className={`num ${bold ? "font-bold text-base" : "font-medium"} ${valueClass ?? ""}`}>{value}</span>
    </div>
  );
}
