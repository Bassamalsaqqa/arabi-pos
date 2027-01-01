import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMatch, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  BarChart3,
  BookUser,
  Boxes,
  CheckCircle2,
  EyeOff,
  Loader2,
  Lock,
  ReceiptText,
  RotateCcw,
  Truck,
  Wallet,
} from "lucide-react";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { api } from "@/services/api";
import type { CurrentBalances, ReceiptFilters, ReportSummary } from "@/types";
import type { DateRange } from "@/utils/storeTime";
import { arabiColors, badgeToneStyle, type BadgeTone } from "./reportTokens";

interface KpiCardProps {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  icon: ReactNode;
  badgeTone: BadgeTone;
  hero?: boolean;
  onSelect?: () => void;
  ariaLabel?: string;
}

function KpiCard({
  label,
  value,
  detail,
  icon,
  badgeTone,
  hero = false,
  onSelect,
  ariaLabel,
}: KpiCardProps) {
  const layout = cn(
    "flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-4 text-start transition-colors duration-150 [overflow-wrap:anywhere] sm:p-5",
    hero
      ? "border border-transparent"
      : "border border-border/70 bg-card text-card-foreground",
    onSelect &&
      (hero
        ? "min-h-28 hover:opacity-95 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-offset-2"
        : "min-h-28 hover:border-muted-foreground/50 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2"),
  );

  const cardStyle = hero
    ? { backgroundColor: arabiColors.rail, color: "#fff" }
    : undefined;

  const badgeStyle = hero
    ? badgeToneStyle.selected
    : badgeToneStyle[badgeTone];

  const contents = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span
          className={cn(
            "text-sm font-semibold leading-snug sm:text-[0.95rem]",
            hero ? "opacity-90" : "text-muted-foreground",
          )}
        >
          {label}
        </span>
        <span
          aria-hidden
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5"
          style={badgeStyle}
        >
          {icon}
        </span>
      </div>
      <div className="min-w-0 space-y-1 [container-type:inline-size]">
        <div
          className="max-w-full text-[clamp(1rem,11cqi,1.75rem)] font-bold leading-tight tracking-tight"
          style={hero ? { color: arabiColors.lime } : undefined}
        >
          <bdi className="num">{value}</bdi>
        </div>
        {detail && (
          <div
            className={cn(
              "text-sm leading-snug",
              hero ? "opacity-80" : "text-muted-foreground",
            )}
          >
            {detail}
          </div>
        )}
      </div>
    </>
  );

  if (onSelect) {
    return (
      <button
        type="button"
        onClick={onSelect}
        aria-label={ariaLabel}
        style={cardStyle}
        className={layout}
      >
        {contents}
      </button>
    );
  }

  return (
    <div style={cardStyle} className={layout}>
      {contents}
    </div>
  );
}

function useDrawerReadiness(enabled: boolean) {
  const shift = useQuery({
    queryKey: ["session", "current"],
    queryFn: api.cashSessions.current,
    enabled,
    staleTime: 0,
  });
  const session = shift.data;
  const stats = useQuery({
    queryKey: ["session", "stats", session?.id],
    queryFn: () => api.cashSessions.stats(session!.id),
    enabled: enabled && !!session && !shift.isError,
    staleTime: 0,
  });
  return { shift, session, stats };
}

export function DrawerReadinessCard({ zone }: { zone?: string }) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const navigate = useNavigate();
  const money = useMoney();
  const { abilities, restricted } = useAuth();
  const canOpenDrawer = hasAbility(abilities, "pos.sell");
  const { shift, session, stats } = useDrawerReadiness(true);

  const isError = shift.isError || (!!session && stats.isError);
  const isLoading = shift.isPending || (!!session && stats.isPending);

  if (isError) {
    return (
      <section
        aria-label={ar ? "جاهزية الصندوق" : "Drawer readiness"}
        className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5"
            style={badgeToneStyle.rose}
          >
            <AlertCircle />
          </span>
          <div className="min-w-0">
            <p className="text-base font-bold text-foreground">
              {ar ? "حالة الصندوق غير متاحة" : "Drawer status unavailable"}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("common.loadError")}
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          className="min-h-11"
          onClick={() => void (shift.isError ? shift : stats).refetch()}
        >
          <RotateCcw aria-hidden />
          {t("common.retry")}
        </Button>
      </section>
    );
  }

  if (isLoading) {
    return (
      <section
        aria-label={ar ? "جاهزية الصندوق" : "Drawer readiness"}
        role="status"
        className="flex min-w-0 items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
      >
        <span
          aria-hidden
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground [&_svg]:size-5"
        >
          <Loader2 className="motion-safe:animate-spin" />
        </span>
        <div className="min-w-0">
          <p className="text-base font-bold">{ar ? "جارٍ فحص الصندوق" : "Checking drawer"}</p>
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        </div>
      </section>
    );
  }

  if (!session) {
    return (
      <section
        aria-label={ar ? "جاهزية الصندوق" : "Drawer readiness"}
        className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5"
            style={badgeToneStyle.amber}
          >
            <Lock />
          </span>
          <div className="min-w-0">
            <p className="text-base font-bold">{t("history.closed")}</p>
          </div>
        </div>
        {canOpenDrawer && !restricted && (
          <Button
            className="min-h-11 font-semibold"
            onClick={() => navigate("/cash-sessions")}
          >
            <Wallet aria-hidden />
            {t("session.open")}
          </Button>
        )}
      </section>
    );
  }

  const current = stats.data;
  const amountLabel = current?.blindClose
    ? t("figures.blind")
    : current?.expectedCash == null
      ? t("figures.missing")
      : money(current.expectedCash);

  return (
    <section
      aria-label={ar ? "جاهزية الصندوق" : "Drawer readiness"}
      className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5"
          style={current?.blindClose ? badgeToneStyle.purple : badgeToneStyle.mint}
        >
          {current?.blindClose ? <EyeOff /> : <CheckCircle2 />}
        </span>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 text-base font-bold">
            <span>{ar ? "الصندوق مفتوح" : "Drawer open"}</span>
            <span className="text-sm font-semibold text-muted-foreground">·</span>
            <span className="text-sm font-semibold text-muted-foreground">
              {t("session.expectedCash")}:{" "}
              <bdi className="num text-foreground">{amountLabel}</bdi>
            </span>
          </p>
          {zone && (
            <p className="text-sm text-muted-foreground">
              {t("figures.opening", { date: formatDateTime(session.openedAt, locale, zone) })}
            </p>
          )}
        </div>
      </div>
      {canOpenDrawer && (
        <Button
          variant="outline"
          className="min-h-11 font-semibold"
          onClick={() => navigate("/cash-sessions")}
        >
          <Wallet aria-hidden />
          {ar ? "إدارة الصندوق" : "Manage drawer"}
        </Button>
      )}
    </section>
  );
}

export function ReportSummaryGrid({
  summary,
  period,
  live,
  zone,
}: {
  summary: ReportSummary;
  period: DateRange;
  live: boolean;
  zone?: string;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const money = useMoney();
  const { abilities, restricted } = useAuth();
  const canSell = hasAbility(abilities, "pos.sell");
  const dashboard = useMatch("/");
  const { shift, session, stats } = useDrawerReadiness(live);
  const receipts = (filters: ReceiptFilters) =>
    canSell ? () => navigate(receiptLink({ ...period, ...filters })) : undefined;

  let fourthCard: KpiCardProps;
  // The dashboard already has a dedicated drawer control above the figures.
  if (!live || (shift.isSuccess && !session && (dashboard || restricted || !canSell))) {
    fourthCard = {
      label: t("figures.beforeReturns"),
      value: money(summary.grossSales),
      detail: t("figures.orderCount", { count: summary.orderCount }),
      icon: <ReceiptText />,
      badgeTone: "blue",
      onSelect: receipts({ kind: "sale" }),
    };
  } else if (shift.isError || (session && stats.isError)) {
    fourthCard = {
      label: t("session.expectedCash"),
      value: t("figures.missing"),
      detail: t("common.retry"),
      icon: <AlertCircle />,
      badgeTone: "rose",
      onSelect: () => void (shift.isError ? shift : stats).refetch(),
    };
  } else if (shift.isPending || (session && stats.isPending)) {
    fourthCard = {
      label: t("session.expectedCash"),
      value: "…",
      detail: t("common.loading"),
      icon: <Loader2 className="motion-safe:animate-spin" />,
      badgeTone: "blue",
    };
  } else if (!session) {
    fourthCard = {
      label: t("history.closed"),
      value: t("session.open"),
      detail: t("dashboard.startSession"),
      icon: <Lock />,
      badgeTone: "amber",
      onSelect: canSell ? () => navigate("/cash-sessions") : undefined,
    };
  } else {
    const current = stats.data;
    fourthCard = {
      label: t("session.expectedCash"),
      value: current?.blindClose
        ? t("figures.blind")
        : current?.expectedCash == null
          ? "—"
          : money(current.expectedCash),
      detail: zone
        ? t("figures.opening", { date: formatDateTime(session.openedAt, locale, zone) })
        : undefined,
      icon: current?.blindClose ? <EyeOff /> : <Wallet />,
      badgeTone: current?.blindClose ? "purple" : "blue",
      onSelect: canSell ? () => navigate("/cash-sessions") : undefined,
    };
  }

  const cards: KpiCardProps[] = [
    {
      label: t("figures.net"),
      value: money(summary.netSales),
      detail: t("figures.orderCount", { count: summary.orderCount }),
      icon: <BarChart3 />,
      badgeTone: "selected",
      hero: true,
      onSelect: receipts({ kind: "posted" }),
    },
    {
      label: t("figures.cash"),
      value: money(summary.cashReceived),
      detail: t("figures.cashApplied"),
      icon: <Wallet />,
      badgeTone: "mint",
      onSelect: receipts({ method: "cash", kind: "sale" }),
    },
    {
      label: t("reports.refunds"),
      value: money(summary.refundAmount),
      detail: t("figures.refundCount", { count: summary.refundCount }),
      icon: <RotateCcw />,
      badgeTone: "amber",
      onSelect: receipts({ kind: "return" }),
    },
    fourthCard,
  ];

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <KpiCard key={card.label} {...card} />
      ))}
    </div>
  );
}

export function Balances({ current }: { current: CurrentBalances }) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const navigate = useNavigate();
  const { abilities } = useAuth();
  const canSell = hasAbility(abilities, "pos.sell");
  const canBills = hasAbility(abilities, "bills.pay");
  const canCatalog = hasAbility(abilities, "catalog.write");

  const items: KpiCardProps[] = [
    {
      label: t("dashboard.totalDebt"),
      value: money(current.customerDebt),
      detail: ar ? "أرصدة الزبائن المفتوحة الآن" : "Open customer balances now",
      icon: <BookUser />,
      badgeTone: "purple",
      onSelect: canSell ? () => navigate("/customer-debts") : undefined,
    },
    {
      label: t("reports.suppliersPayable"),
      value: money(current.outstandingBills),
      detail: ar ? "متبقي غير مسدّد للمورّدين" : "Unpaid supplier balance now",
      icon: <Truck />,
      badgeTone: "amber",
      onSelect: canBills ? () => navigate("/supplier-bills") : undefined,
    },
    {
      label: t("reports.lowStockCount"),
      value: String(current.lowStock),
      detail: ar ? "أصناف تحتاج مراجعة الكمية" : "Items at or below reorder point",
      icon: <Boxes />,
      badgeTone: current.lowStock > 0 ? "amber" : "mint",
      onSelect: canCatalog ? () => navigate("/products?lowStock=1") : undefined,
    },
  ];

  return (
    <section className="space-y-3" aria-label={t("figures.current")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">{t("figures.current")}</h2>
        <span className="text-sm text-muted-foreground">
          {ar ? "أرصدة لحظية مستقلة عن الفترة" : "Point-in-time balances, separate from sales period"}
        </span>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
        {items.map((item) => (
          <KpiCard key={item.label} {...item} />
        ))}
      </div>
    </section>
  );
}
