import { useInfiniteQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useRecordParam } from "@/hooks/useRecordParam";
import { api } from "@/services/api";
import type { PlatformAuditAction, PlatformAuditLog, Tenant } from "@/types";
import { usePlatform } from "../usePlatform";
import { PracticeBadge } from "./Practice";
import { ActivityChanges } from "./ActivityChanges";

const actions: PlatformAuditAction[] = [
  "tenant.created", "tenant.updated", "branch.created", "tenant.suspended", "tenant.activated", "owner.access_reset",
  "plan.changed", "subscription.updated", "subscription.extended", "subscription.renewed", "subscription.paused",
  "subscription.resumed", "subscription.cancelled", "invoice.created", "invoice.paid", "invoice.payment_reversed",
  "invoice.refunded", "invoice.voided", "platform.security.updated",
];

function Item({ row, company }: { row: PlatformAuditLog; company?: Tenant }) {
  const { text, name, amount, time } = usePlatform();
  const value = row.after?.amount;
  const invoice = row.after?.invoiceNumber ?? row.before?.invoiceNumber;
  const tab = row.targetType === "user" ? "access" : row.targetType === "store" || row.targetType === "branch" ? "branches"
    : row.targetType === "invoice" ? "invoices" : "subscription";
  return <li className="min-w-0 space-y-1 p-4 sm:px-6">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h3 className="font-semibold">{text(actions.includes(row.action) ? row.action : "pastActivity")}</h3>
      <time className="text-sm text-muted-foreground" dateTime={row.createdAt}>{time(row.createdAt)}</time>
    </div>
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      {company ? <Link to={`/admin/tenants?tenant=${company.id}&tab=${tab}`} className="inline-flex min-h-11 flex-wrap items-center gap-x-1 font-medium text-primary hover:underline">
        {company.isPractice && <PracticeBadge />}<bdi>{name(company)}</bdi> · <bdi dir="ltr">{company.companyCode}</bdi>
      </Link> : row.tenantId ? <bdi>{row.tenantId}</bdi> : <span>{text("platform")}</span>}
      {row.targetType === "invoice" && <Link className="inline-flex min-h-11 flex-wrap items-center gap-x-1 font-medium text-primary underline underline-offset-4"
        to={"/admin/invoices?invoice=" + encodeURIComponent(row.targetId)}><bdi>{invoice || row.targetId}</bdi></Link>}
      {typeof value === "number" && <bdi className="num font-semibold">{amount(value, String(row.after?.currency || "ILS"))}</bdi>}
      <span className="text-muted-foreground">{text("actor")} · <bdi>{row.actorName || row.actorAdminId || "—"}</bdi></span>
    </div>
    {row.reason && <p className="pt-1 text-sm">{text("reason")} · <bdi>{row.reason}</bdi></p>}
    {row.action === "invoice.paid" && row.after?.reasonCode === "verified_legacy_bank_transfer" &&
      <p className="text-sm">{text("bankEvidenceLinked")}</p>}
    {row.after?.contactChanged === true && <p className="text-sm">{text("contactChanged")}</p>}
    <ActivityChanges row={row} />
  </li>;
}

export function Activity({ companies, tenant }: { companies: Tenant[]; tenant?: Tenant }) {
  const { text, name } = usePlatform();
  const [params, setParams] = useSearchParams();
  const [selected, setTenant] = useRecordParam("tenant");
  const tenantId = tenant?.id ?? selected;
  const action = actions.find(value => value === params.get("action")) ?? "all";
  const choose = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === "all") next.delete("action");
    else next.set("action", value);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const history = useInfiniteQuery({
    queryKey: ["admin", "activity", tenantId, action],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.platform.activity({ tenantId, action, before: pageParam, limit: 25 }),
    getNextPageParam: result => result.nextCursor ?? undefined,
    staleTime: 0, retry: false,
  });
  const entries = history.data?.pages.flatMap(page => page.rows);
  const shops = new Map(companies.map(shop => [shop.id, shop]));
  return <section aria-label={text("activity")} className="min-w-0 space-y-4">
    <div className="grid items-center gap-4 sm:grid-cols-2">
      {tenant ? <h2 className="text-lg font-semibold">{text("activity")}</h2> :
        <NativeSelect id="activityTenant" aria-label={text("company")} value={tenantId ?? ""} onChange={e => setTenant(e.target.value)}>
          <option value="">{text("allCompanies")}</option>
          {tenantId && !shops.has(tenantId) && <option value={tenantId}>{text("missingShop")}</option>}
          {companies.map(c => <option key={c.id} value={c.id}>{name(c)} · {c.companyCode}</option>)}
        </NativeSelect>}
      <NativeSelect id="activityAction" aria-label={text("action")} value={action} onChange={e => choose(e.target.value)}>
        <option value="all">{text("allActions")}</option>
        {actions.map(key => <option key={key} value={key}>{text(key)}</option>)}
      </NativeSelect>
    </div>
    {(!entries || history.isError) && <QueryState query={history.isFetchNextPageError
      ? { isError: true, refetch: history.fetchNextPage } : history} />}
    {!!entries?.length && <ol data-testid="activity-list" className="divide-y surface-panel">
      {entries.map(row => <Item key={row.id} row={row} company={shops.get(row.tenantId ?? "")} />)}
    </ol>}
    {history.isSuccess && !entries?.length && <p role="status" data-testid="activity-empty"
      className="surface-panel p-4 sm:p-6 text-sm text-muted-foreground">{text("noActivity")}</p>}
    {history.hasNextPage && !history.isFetchNextPageError && <Button variant="outline" className="w-full" disabled={history.isFetching}
      onClick={() => void history.fetchNextPage()}>{text("more")}</Button>}
  </section>;
}
