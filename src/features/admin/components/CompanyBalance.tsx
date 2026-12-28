import { useMemo } from "react";
import { Link } from "react-router-dom";
import { AccountSummary } from "@/components/AccountSummary";
import { Button } from "@/components/ui/button";
import type { PlatformInvoice } from "@/types";
import { needsInvoiceReview } from "@/utils/billing";
import { balanceLabels, companyBalance, type BalanceView } from "@/utils/companyBalance";
import { usePlatform } from "../usePlatform";

export function CompanyBalance({ rows, tenantId, select }: {
  rows: PlatformInvoice[]; tenantId: string; select: (view: BalanceView | "review") => void;
}) {
  const { text, day, amount } = usePlatform();
  const balance = useMemo(() => companyBalance(rows, tenantId), [rows, tenantId]);
  const asOf = rows.find(row => row.tenantId === tenantId)?.asOf;
  const views: BalanceView[] = ["open", "current", "pastDue"];
  if (balance.undated) views.push("undated");
  const excluded = (["disputed", "voided"] as const).filter(key => balance[key] !== 0);
  return <section data-testid="company-balance" aria-label={text("openBalance")} className="mb-4 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {asOf && <p className="text-sm text-muted-foreground">{text("asOfBalance")} <bdi>{day(asOf)}</bdi></p>}
      <Button asChild variant="outline"><Link to={"/admin/invoices?view=collections&tenant=" + encodeURIComponent(tenantId)}>
        {text("statement")}
      </Link></Button>
    </div>
    <AccountSummary items={views.map(key => ({
      label: text(balanceLabels[key]), value: amount(balance[key]), emphasis: key === "open", onSelect: () => select(key),
    }))} />
    {!!excluded.length && <div className="flex flex-wrap items-center gap-x-4 text-sm">
      <span className="text-muted-foreground">{text("outsideBalance")}</span>
      {excluded.map(key => <button key={key} type="button" onClick={() => select(key)}
        className="min-h-11 text-start font-medium text-primary underline underline-offset-4">
        {text(balanceLabels[key])} · <bdi className="num">{amount(balance[key])}</bdi>
      </button>)}
    </div>}
    {rows.some(row => row.tenantId === tenantId && needsInvoiceReview(row)) && <button type="button"
      className="min-h-11 text-start text-sm font-medium text-destructive underline underline-offset-4" onClick={() => select("review")}>
      {text("balanceWarning")}
    </button>}
  </section>;
}
