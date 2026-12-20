import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Coins, CreditCard, FileDown, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import { ReportSummaryGrid } from "./components/ReportSummaryGrid";
import { ReportBreakdowns } from "./components/ReportBreakdowns";
import { ExceptionInbox } from "./components/ExceptionInbox";

function localDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultRange() {
  const today = new Date();
  return { from: localDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: localDate(today) };
}

export default function ReportsPage() {
  const { locale } = useI18n();
  const money = useMoney();
  const arabic = locale === "ar";
  const initial = defaultRange();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const validRange = from !== "" && to !== "" && from <= to;
  const { data: report, isFetching } = useQuery({
    queryKey: ["reports", "range", from, to],
    queryFn: () => api.reports.range(from, to),
    enabled: validRange,
  });

  const setPreset = (days: number | "month") => {
    const today = new Date();
    setTo(localDate(today));
    setFrom(days === "month"
      ? localDate(new Date(today.getFullYear(), today.getMonth(), 1))
      : localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1)));
  };

  const exportCsv = async () => {
    try {
      const exported = await api.reports.rangeCsv(from, to);
      const url = URL.createObjectURL(new Blob([exported.content], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = exported.filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const subtitle = validRange
    ? `${formatDate(`${from}T00:00:00`, locale)} - ${formatDate(`${to}T00:00:00`, locale)}`
    : arabic ? "اختر فترة صحيحة" : "Select a valid range";

  return (
    <PageContainer>
      <PageHeader
        title={arabic ? "التقارير والاستثناءات" : "Reports and exceptions"}
        subtitle={subtitle}
        actions={
          <AnimatedButton
            variant="iconSwap"
            size="sm"
            onClick={exportCsv}
            disabled={!validRange || isFetching}
            icon={<FileDown className="h-4 w-4" />}
          >
            {arabic ? "تصدير CSV" : "Export CSV"}
          </AnimatedButton>
        }
      />

      <div className="mb-5 flex flex-col gap-3 border-y bg-muted/20 px-3 py-3 sm:flex-row sm:items-end">
        <div className="grid flex-1 grid-cols-2 gap-2">
          <label className="space-y-1 text-xs font-medium">
            <span>{arabic ? "من" : "From"}</span>
            <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="space-y-1 text-xs font-medium">
            <span>{arabic ? "إلى" : "To"}</span>
            <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setPreset(1)}>{arabic ? "اليوم" : "Today"}</Button>
          <Button variant="outline" size="sm" onClick={() => setPreset(7)}>{arabic ? "7 أيام" : "7 days"}</Button>
          <Button variant="outline" size="sm" onClick={() => setPreset(30)}>{arabic ? "30 يوماً" : "30 days"}</Button>
          <Button variant="outline" size="sm" onClick={() => setPreset("month")}>{arabic ? "هذا الشهر" : "This month"}</Button>
        </div>
      </div>

      <ReportSummaryGrid summary={report?.summary} changes={report?.comparison.changes} />

      <div className="my-5 grid gap-3 sm:grid-cols-3">
        <PaymentTile icon={<Coins className="h-4 w-4" />} label={arabic ? "نقدي" : "Cash"} value={money(report?.payments.find((row) => row.method === "cash")?.amount ?? 0)} />
        <PaymentTile icon={<CreditCard className="h-4 w-4" />} label={arabic ? "بطاقة" : "Card"} value={money(report?.payments.find((row) => row.method === "card")?.amount ?? 0)} />
        <PaymentTile icon={<UserCheck className="h-4 w-4" />} label={arabic ? "دين" : "Debt"} value={money(report?.payments.find((row) => row.method === "debt")?.amount ?? 0)} />
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(320px,1fr)]">
        <ReportBreakdowns report={report} />
        <ExceptionInbox items={report?.exceptions.items} counts={report?.exceptions.counts} />
      </div>
    </PageContainer>
  );
}

function PaymentTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 border-s-4 border-s-primary bg-card p-4 shadow-sm">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary">{icon}</div>
      <div className="flex-1 text-sm font-medium">{label}</div>
      <div className="num font-bold">{value}</div>
    </div>
  );
}
