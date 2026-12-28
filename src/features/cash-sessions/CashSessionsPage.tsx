import { useEffect, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRightLeft, ChevronRight, RefreshCw, Wallet } from "lucide-react";
import { toast } from "sonner";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { AccountSummary } from "@/components/AccountSummary";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { OpenSessionDialog } from "@/features/pos/components/OpenSessionDialog";
import { PendingCardReturns } from "./components/PendingCardReturns";
import { PendingReturns } from "./components/PendingReturns";
import { useDrawerRelease } from "./useDrawerRelease";
import { usePendingReturns } from "@/hooks/usePendingReturns";
import { useLedger } from "@/hooks/useLedger";
import { useRecordParam } from "@/hooks/useRecordParam";
import { useSavedTender } from "@/hooks/useTenderRecord";
import { useMoney } from "@/hooks/useMoney";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { checkBranchTerminals } from "@/services/tenderLock";
import { reviewEvent } from "@/services/deviceTickets";
import { OwnerPaymentReview } from "./components/OwnerPaymentReview";
import { SavedTenderReview } from "./components/SavedTenderReview";
import { DeviceReview } from "./components/DeviceReview";
import { ticketScope, unsettledTicket, unresolvedCount } from "@/services/ticketStorage";
import type { CashSessionStats, CloseCashSessionInput } from "@/types";
import { CloseDialog } from "./components/CloseDialog";
import { DrawerBreakdown } from "./components/DrawerBreakdown";
import { DrawerEventDialog } from "./components/DrawerEventDialog";
import { movementSlot, recordMovement, signedMovement } from "@/services/drawerMovement";
import { manualLabels, type DrawerEventDraft } from "./movements";
import { MovementHistory } from "./components/MovementHistory";
import { MovementRecovery } from "./components/MovementRecovery";
import { ShiftReportDialog } from "./components/ShiftReportDialog";

type Action = { type: "close"; draft: CloseCashSessionInput } | { type: "movement"; draft: DrawerEventDraft };

function paymentUnderReview(error: Error | null) {
  return (error instanceof ApiError && !!error.fields?.paymentReview) || error?.message === "payment-review/pending";
}

function watchDevice(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(reviewEvent, notify);
  window.addEventListener("pos:payment-access", notify);
  window.addEventListener("focus", notify);
  window.addEventListener("pageshow", notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(reviewEvent, notify);
    window.removeEventListener("pos:payment-access", notify);
    window.removeEventListener("focus", notify);
    window.removeEventListener("pageshow", notify);
  };
}

export default function CashSessionsPage() {
  const { t } = useI18n();
  const money = useMoney();
  const { user, register, abilities, restricted, selectedStore } = useAuth();
  const supervisor = abilities.includes("pos.void") || abilities.includes("*");
  const { store } = useStore();
  const { refresh, explain } = useLedger();
  const shift = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, staleTime: 0 });
  const history = useQuery({ queryKey: ["sessions"], queryFn: api.cashSessions.list, staleTime: 0 });
  const current = shift.data;
  const canReadJournal = hasAbility(abilities, "reports.read");
  const canReview = abilities.includes("expenses.write") || abilities.includes("*");
  const returns = usePendingReturns(canReview);
  const role = selectedStore && (user?.rolesByStore?.[selectedStore.id] ?? user?.role);
  const reviewCards = supervisor && (role === "owner" || role === "manager");
  const cardReturns = useQuery({
    queryKey: ["session", "card-returns", selectedStore?.id, user?.id],
    queryFn: api.cashSessions.pendingCardReturns, enabled: reviewCards, retry: false, staleTime: 0, gcTime: 0,
    refetchOnWindowFocus: "always", refetchInterval: 15000,
  });
  const cardBlocked = reviewCards && !!current && (!cardReturns.isSuccess || cardReturns.data.some(c => c.cashSessionId === current.id));
  const returnBlocked = cardBlocked || (canReview && !!current && (!returns.isSuccess || returns.data.some(c => c.cashSessionId === current.id)));
  const storeId = current?.storeId ?? selectedStore?.id;
  const { record } = useSavedTender();
  const unresolved = useSyncExternalStore(watchDevice, () => storeId ? unresolvedCount(storeId) : 0);
  useEffect(() => {
    if (!storeId || !unresolved) return;
    const check = () => { void checkBranchTerminals(storeId).catch(() => undefined); };
    check();
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [storeId, unresolved, shift.dataUpdatedAt]);
  const pendingMove = useSyncExternalStore(watchDevice, () => {
    try { return storeId && movementSlot(storeId); } catch { return undefined; }
  });
  const warning = unresolved == null ? t("pos.storageFailed") : unresolved > 0 ? t("drawer.local") + " · " + unresolved : undefined;
  const stats = useQuery({
    queryKey: ["session", "stats", current?.id], queryFn: () => api.cashSessions.stats(current!.id), enabled: !!current, staleTime: 0,
  });
  const paymentBlocked = role === "owner" && !!stats.data?.ownerReviewPending;
  const released = useDrawerRelease(storeId, user?.id, current?.id, unresolved);
  const checkingClose = released || stats.fetchStatus !== "idle" ||
    (reviewCards && cardReturns.fetchStatus !== "idle") || (canReview && returns.fetchStatus !== "idle");
  const devices = useQuery({ queryKey: ["registers"], queryFn: api.staffAccess.listRegisters, enabled: !!current, staleTime: 0 });
  const choose = !!devices.data?.length && !devices.data.some(r => r.id === register?.id && r.active);
  const [dialog, setDialog] = useState<"open" | "close" | "movement" | "history" | "journal" | "register" | "review" | null>(null);
  const movementContext = current && user ? ticketScope(current.storeId, user.id, register?.id) + "." + current.id : undefined;
  const [moveAt, setMoveAt] = useState<string>();
  const [approval, setApproval] = useState<(Action & { id: string }) | null>(null);
  // Keep the count bound to the figures shown when it began, even on a background refresh.
  const [count, setCount] = useState<{ id: string; stats: CashSessionStats; changed?: boolean }>();
  const reviewAgain = async () => {
    setApproval(null);
    post.reset();
    const latest = await stats.refetch();
    if (latest.data?.review && latest.isSuccess && current) setCount({ id: current.id, stats: latest.data, changed: true });
    else await refresh();
  };
  const [report, setReport] = useRecordParam("session");
  const opening = useMutation({
    mutationFn: (data: { openingFloat: number; notes?: string }) => api.cashSessions.open({ ...data, openedByUserId: user!.id }),
    onSuccess: s => {
      void refresh();
      setDialog(null);
      if (s.status === "closed") setReport(s.id);
    },
    onError: error => { void shift.refetch(); void devices.refetch(); toast.error(explain(error)); },
  });
  const post = useMutation({
    networkMode: "always",
    mutationFn: async (input: Action & { id: string; approvalToken?: string }) => {
      if (input.type === "movement") {
        if (!user || !current || current.id !== input.id || input.draft.expectedRegisterId !== (register?.id ?? null)) throw new Error("Drawer changed");
        return recordMovement(current.storeId, user.id, register?.id, input.id, input.draft, idempotencyKey =>
          api.cashSessions.addEvent(input.id, { ...input.draft, idempotencyKey, approvalToken: input.approvalToken }));
      }
      if (paymentBlocked) throw new Error("payment-review/pending");
      if (cardBlocked) throw new Error("card-return/pending");
      if (returnBlocked) throw new Error("return/pending");
      if (checkingClose || !stats.isSuccess || !stats.data?.review) throw new Error(t("drawer.unsettled"));
      if (!current || unresolvedCount(current.storeId) !== 0 || unsettledTicket(ticketScope(current.storeId, user!.id, register?.id))) throw new Error(t("drawer.unsettled"));
      return api.cashSessions.close(input.id, { ...input.draft, approvalToken: input.approvalToken });
    },
    onSuccess: (_, action) => {
      setDialog(null);
      void refresh();
      if (action.type === "close") setReport(action.id);
      else toast.success(t("ledger.confirmed"));
    },
    onError: async (error, input) => {
      if (input.type === "close" && paymentUnderReview(error)) {
        setApproval(null);
        // Keep the draft bound to the original count. A refresh must never retry the close.
        void stats.refetch();
        return;
      }
      if (input.type === "close" && ((error instanceof ApiError && error.fields?.review) || error.message === "session/changed")) {
        return reviewAgain();
      }
      if (error instanceof ApiError && error.fields?.approval) {
        setApproval({ id: input.id, type: input.type, draft: input.draft } as Action & { id: string });
      } else if (input.type === "movement") {
        if (error.message === "movement/offline") return void toast.error(t("network.offline"));
        if (error.message === "movement/reviewed" || error.message === "Drawer changed" ||
          (error instanceof ApiError && (error.status === 404 || error.fields?.register))) {
          setDialog(null);
          toast.info(t(error.message === "movement/reviewed" ? "drawer.moveReviewed" : "drawer.sessionChanged"));
          void refresh();
          return;
        }
        try {
          if (storeId && movementSlot(storeId)) setDialog(null);
          else toast.error(explain(error));
        } catch { toast.error(t("pos.storageFailed")); }
      }
      if ((error instanceof ApiError && error.fields?.cardReturn) || error.message === "card-return/pending") {
        toast.error(t("cardReturn.pending"));
        void refresh();
      }
      if (error instanceof ApiError && (error.fields?.session || error.fields?.returnClaim || error.status === 404)) void refresh();
    },
  });
  const submit = (action: Action) => {
    if (!current || post.isPending || (action.type === "movement" && (!moveAt || moveAt !== movementContext))) return;
    const input = action.type === "movement"
      ? { ...action, id: current.id, draft: { ...action.draft, expectedRegisterId: register?.id ?? null } }
      : { ...action, id: current.id };
    if (action.type === "movement" && user?.role === "cashier") setApproval(input);
    else post.mutate(input);
  };
  const open = (type: typeof dialog) => {
    post.reset();
    setMoveAt(type === "movement" ? movementContext : undefined);
    setCount(type === "close" && current && stats.data ? { id: current.id, stats: stats.data } : undefined);
    setDialog(type);
  };
  const zone = store?.settings?.localization.timezone;
  const past = history.data?.filter(s => s.status === "closed") ?? [];
  const figures = stats.data;
  const approvalText = () => {
    if (!approval) return "";
    if (approval.type === "close") {
      const { closingAmount, denominations, varianceReason } = approval.draft;
      const amount = closingAmount ?? (denominations ?? []).reduce((n, d) => n + Math.round(d.value * 100) * d.count, 0) / 100;
      const expected = count?.stats.expectedCash;
      const delta = expected == null ? null : (Math.round(amount * 100) - Math.round(expected * 100)) / 100;
      return [t("session.close"), t("session.closingAmount") + " " + money(amount),
        expected != null && t("session.expectedCash") + " " + money(expected),
        delta != null && t(delta < 0 ? "session.diffShort" : delta > 0 ? "session.diffOver" : "session.diffMatch") + " " + money(Math.abs(delta)),
        varianceReason].filter(Boolean).join("\n");
    }
    const { type, reasonCode, reasonNote } = approval.draft;
    return [t(manualLabels[type]), money(signedMovement(approval.draft)), reasonCode, reasonNote].filter(Boolean).join(" · ");
  };
  const busy = post.isPending || !!approval;
  const closeWarning = warning ?? (paymentBlocked || paymentUnderReview(post.error) ? t("drawer.paymentReviewCount") : undefined);
  const ready = !!figures?.review && !stats.isError && !devices.isError && devices.isSuccess && !choose;
  return (
    <PageContainer>
      <PageHeader title={t("nav.cashSessions")} subtitle={t("drawer.shared")} actions={
        current && !shift.isError && <Button variant="outline" onClick={() => void refresh()} disabled={stats.isFetching}>
          <RefreshCw />{t("drawer.refresh")}
        </Button>
      } />
      {reviewCards && <>
        {(cardReturns.isPending || cardReturns.isError) && <div className="mb-4">
          <h2 className="font-semibold">{t("cardReturn.title")}</h2>
          <QueryState query={cardReturns} />
        </div>}
        {!!cardReturns.data?.length && <PendingCardReturns key={[selectedStore?.id, user?.id, register?.id].join("/")}
          claims={cardReturns.data} unavailable={!cardReturns.isSuccess} checking={cardReturns.isFetching}
          retry={() => void cardReturns.refetch()} />}
      </>}
      {canReview && (returns.isError ? <QueryState query={returns} /> : !!returns.data?.length &&
        <PendingReturns claims={returns.data} />)}
      {paymentBlocked && <p role="alert" className="mb-3 rounded-lg border border-warning/60 bg-card p-3">
        {t("drawer.paymentReview")}
      </p>}
      {role === "owner" && <OwnerPaymentReview key={storeId} restricted={restricted} pendingReview={figures?.ownerReviewPending} />}
      <SavedTenderReview drawerId={shift.isSuccess ? current?.id : undefined} review={supervisor && unresolved === 1 ? () => open("review") : undefined} />
      {storeId && pendingMove && !post.isPending && <MovementRecovery key={pendingMove} storeId={storeId} cashierId={user?.id}
        register={register?.id} supervisor={supervisor} review={() => open("review")} refresh={refresh} />}
      {warning && !((record || pendingMove) && unresolved === 1) && <div role="alert" className="mb-4 space-y-1 rounded-lg border border-warning/60 bg-card p-3">
        <strong>{warning}</strong>
        <p className="text-sm">{t("drawer.resolveLocal")}</p>
        {supervisor && !!unresolved && <Button variant="outline" className="mt-2 h-auto min-h-11 whitespace-normal"
          onClick={() => open("review")}>{t("drawer.review")}</Button>}
      </div>}
      {shift.isError || shift.isPending ? <QueryState query={shift} /> : !current ? (
        <EmptyState title={t("dashboard.noSession")} hint={t(restricted ? "access.stopped" : "dashboard.startSession")} icon={<Wallet />}
          action={!restricted && <Button size="lg" onClick={() => open("open")}>{t("session.open")}</Button>} />
      ) : (
        <section className="surface-panel min-w-0 space-y-5 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <span className="size-2.5 rounded-full bg-success" />{t("dashboard.openSession")}
              </h2>
              <p className="text-sm text-muted-foreground"><ReceiptDateTime iso={current.openedAt} timeZone={zone} operator={current.openedByName} /></p>
            </div>
            <div className="flex flex-wrap gap-2">
              {choose ? <Button onClick={() => open("register")}>{t("staff.selectRegister")}</Button> : <>
                {!restricted && <Button variant="outline" data-testid="cash-movement" disabled={!ready || busy || !!pendingMove || unresolved == null} onClick={() => open("movement")}><ArrowRightLeft />{t("drawer.movement")}</Button>}
                <Button size="lg" disabled={!ready || busy || checkingClose || !!warning || paymentBlocked || returnBlocked} onClick={() => open("close")}>{t("session.close")}</Button>
              </>}
            </div>
          </div>
          {devices.isError && <QueryState query={devices} />}
          {stats.isError || !figures ? <QueryState query={stats} /> : figures.blindClose ? <DrawerBreakdown stats={figures} /> : <>
            <AccountSummary items={[
              { label: t("session.expectedCash"), value: money(figures.expectedCash) },
              { label: t("ledger.cashNet"), value: money(figures.cashSales) },
              { label: t("ledger.debtCollected"), value: money(figures.collections) },
              { label: t("ledger.salesNet"), value: money(figures.totalSales) },
            ]} />
            <details>
              <summary className="min-h-11 cursor-pointer py-2 font-semibold text-primary">{t("drawer.details")}</summary>
              <div className="max-w-xl"><DrawerBreakdown stats={figures} /></div>
            </details>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => open("history")}>{t("drawer.manual")}</Button>
              {canReadJournal && <Button variant="outline" onClick={() => open("journal")}>{t("drawer.history")}</Button>}
            </div>
          </>}
        </section>
      )}
      <section className="mt-7">
        <h2 className="mb-3 text-lg font-bold">{t("session.history")}</h2>
        {history.isPending || history.isError ? <QueryState query={history} /> : !past.length ? <p className="text-muted-foreground">{t("session.emptyHistory")}</p> :
          <div className="surface-panel divide-y overflow-hidden">
            {past.map(s => <button key={s.id} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 p-4 text-start hover:bg-muted sm:grid-cols-[1.5fr_1fr_1fr_auto]" onClick={() => setReport(s.id)}>
              <span className="min-w-0"><ReceiptDateTime iso={s.closedAt || s.openedAt} timeZone={zone} />
                <span className="block text-sm text-muted-foreground"><bdi>{s.closedByName}</bdi> · <bdi dir="ltr" className="num">{s.id.slice(-8)}</bdi></span></span>
              <span className="col-start-2 row-span-3 row-start-1 justify-self-end sm:order-last sm:col-auto sm:row-auto"><ChevronRight className="size-5 rtl:rotate-180" /></span>
              <span className="flex flex-wrap gap-x-2 sm:block"><span className="block text-sm text-muted-foreground">{t("session.closingAmount")}</span>
                <bdi className="num font-bold">{s.closingAmount == null ? "—" : money(s.closingAmount)}</bdi></span>
              <span className="flex flex-wrap gap-x-2 sm:block"><span className="block text-sm text-muted-foreground">{t("session.difference")}</span>
                <bdi className={s.difference ? "num font-bold text-destructive" : "num"}>{s.difference == null ? "—" : money(s.difference)}</bdi></span>
            </button>)}
          </div>}
      </section>
      {!restricted && dialog === "open" && !current && <OpenSessionDialog open onClose={() => open(null)}
        onSubmit={(openingFloat, notes) => opening.mutate({ openingFloat, notes })} submitting={opening.isPending} />}
      {dialog === "register" && choose && <OpenSessionDialog open onClose={() => open(null)} />}
      {dialog === "close" && current && count?.id === current.id && <CloseDialog key={current.id} stats={count.stats} busy={busy || stats.isFetching} onCancel={() => open(null)}
        blocked={!!closeWarning || !ready || checkingClose || returnBlocked} error={closeWarning ?? (cardBlocked ? t("cardReturn.pending") : returnBlocked ? t("collection.pending") : stats.isError ? t("ledger.retry") : post.error
          ? post.error.message === t("drawer.unsettled") ? post.error.message : explain(post.error)
          : count.changed ? t("drawer.changed") : undefined)}
        onSubmit={draft => submit({ type: "close", draft })} />}
      {!restricted && dialog === "movement" && current && !!moveAt && moveAt === movementContext && <DrawerEventDialog open submitting={busy} onClose={() => open(null)}
        onSubmit={draft => submit({ type: "movement", draft })} />}
      {(dialog === "history" || (dialog === "journal" && canReadJournal)) && current && figures && !figures.blindClose &&
        <MovementHistory id={current.id} manual={dialog === "history"} onClose={() => open(null)} />}
      {dialog === "review" && supervisor && storeId && <DeviceReview storeId={storeId} onClose={() => open(null)} onDone={() => {
        open(null);
        void refresh();
      }} />}
      {approval && <ManagerApprovalDialog summary={approvalText()} action="cash.adjust" onReviewChanged={reviewAgain}
        operation={{ path: "cash-sessions/" + approval.id + (approval.type === "close" ? "/close" : "/events"), body: approval.draft }}
        onClose={() => setApproval(null)} onApproved={grant => {
        if (approval && current?.id === approval.id && (approval.type !== "movement" || moveAt === movementContext)) post.mutate({ ...approval, approvalToken: grant.token });
        setApproval(null);
      }} />}
      {report && <ShiftReportDialog id={report} onClose={() => setReport(undefined)} />}
    </PageContainer>
  );
}
