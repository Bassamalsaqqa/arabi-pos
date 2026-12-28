import { Link } from "react-router-dom";
import { ApplyCredit } from "./components/ApplyCredit";
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Pencil, Plus, Search, Users } from "lucide-react";
import { useStore } from "@/app/StoreProvider";
import { AccountSummary } from "@/components/AccountSummary";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, useI18n } from "@/i18n/I18nProvider";
import { useRecordParam } from "@/hooks/useRecordParam";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Supplier, SupplierBill } from "@/types";
import { storeDay } from "@/utils/storeTime";
import { BillDialog } from "./components/BillDialog";
import { BillPayment } from "./components/BillPayment";
import { PaymentHistory } from "./components/PaymentHistory";
import { SupplierEditor } from "./components/SupplierEditor";

export default function SupplierBillsPage() {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const zone = store?.settings?.localization.timezone;
  const today = storeDay(zone);
  const money = useMoney();
  const bills = useQuery({ queryKey: ["bills"], queryFn: api.supplierBills.list, staleTime: 0 });
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: api.supplierBills.listSuppliers });
  const totals = useQuery({ queryKey: ["bills", "totals"], queryFn: api.supplierBills.totals, staleTime: 0 });
  const credits = useQuery({ queryKey: ["bills", "credits"], queryFn: api.supplierBills.credits, enabled: !!totals.data?.availableCredit, staleTime: 0 });
  const available = useMemo(() => {
    const bySupplier = new Map<string, number>();
    if (totals.data?.availableCredit) for (const c of credits.data ?? []) {
      bySupplier.set(c.supplierId, (bySupplier.get(c.supplierId) ?? 0) + Math.round(c.available * 100));
    }
    return bySupplier;
  }, [totals.data?.availableCredit, credits.data]);
  const [creditBill, setCreditBill] = useState<SupplierBill>();
  const [search, setSearch] = useState("");
  const [bill, focusBill] = useRecordParam("bill");
  const [unpaid, setUnpaid] = useState(false);
  const supplierList = useRef<HTMLHeadingElement>(null);
  const billList = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState<Supplier>();
  const [editor, edit] = useState<Supplier | "new">();
  const [creating, setCreating] = useState(false);
  const pendingBill = api.supplierBills.pendingCreate();
  const [paying, setPaying] = useState<SupplierBill>();
  const needle = search.toLocaleLowerCase().trim();
  const balances = useMemo(() => {
    const sums = new Map<string, number>();
    for (const b of bills.data ?? []) sums.set(b.supplierId, (sums.get(b.supplierId) ?? 0) + Math.round(b.remainingAmount * 100));
    return sums;
  }, [bills.data]);
  const matches = (...parts: Array<string | undefined>) => parts.some(s => s?.toLocaleLowerCase().includes(needle));
  const rows = bills.data?.filter(b => (!bill || b.id === bill) && (!selected || selected.id === b.supplierId) &&
    (!unpaid || b.remainingAmount > 0) && matches(b.invoiceNumber, b.supplierName));
  const vendors = suppliers.data?.filter(s => matches(s.name, s.phone));

  return (
    <PageContainer>
      <PageHeader title={t("bills.title")} divider={false} actions={<>
        <Button variant="secondary" onClick={() => edit("new")}>{t("suppliers.add")}</Button>
        <Button size="lg" className="whitespace-normal" disabled={!pendingBill && !suppliers.isSuccess} onClick={() => setCreating(true)}>
          {!pendingBill && <Plus />}{t(pendingBill ? "bills.reviewBill" : "bills.add")}
        </Button>
      </>} />
      <div className="mb-4 sm:mb-6">
        {totals.isError || !totals.data ? <QueryState query={totals} /> : <AccountSummary items={[
          { label: t("suppliers.totalPayable"), emphasis: true, value: money(totals.data.outstanding) },
          { label: t("bills.paid"), value: money(totals.data.paid) },
          { label: t("bills.credited"), value: money(totals.data.credited) },
          ...(totals.data.availableCredit ? [{ label: t("supplier.available"), value: money(totals.data.availableCredit) }] : []),
          { label: t("bills.open"), value: totals.data.unpaid },
        ]} />}
      </div>
      {!!totals.data?.availableCredit && credits.isError && <QueryState query={credits} />}
      <div className="mb-3 flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label={t("bills.search")} className="ps-9" placeholder={t("bills.searchHint")} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1">
          {[false, true].map(only => <Button key={String(only)} variant="ghost" className="min-w-11 whitespace-normal px-3 aria-pressed:bg-card aria-pressed:shadow-sm"
            aria-pressed={unpaid === only} onClick={() => setUnpaid(only)}>{t(only ? "bills.open" : "common.all")}</Button>)}
        </div>
        <Button variant="ghost" className="ms-auto whitespace-normal px-2 xl:hidden" onClick={() => {
          supplierList.current?.focus({ preventScroll: true });
          supplierList.current?.scrollIntoView({ block: "start" });
        }}><Users />{t("suppliers.title")}</Button>
      </div>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:gap-6">
        <section ref={billList} tabIndex={-1} aria-label={t("bills.title")} className="min-w-0">
          {bill && <Button variant="outline" className="mb-3" onClick={() => focusBill()}>{t("history.clear")}</Button>}
          {selected && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary-soft px-3 py-2 [overflow-wrap:anywhere]">
            <div className="min-w-0"><strong><bdi>{selected.name}</bdi></strong><p className="text-sm text-muted-foreground">{[selected.phone, selected.note].filter(Boolean).join(" · ")}</p></div>
            <Button variant="outline" onClick={() => setSelected(undefined)}>{t("ledger.previous")}</Button>
          </div>}
          {bills.isError || bills.isPending ? <QueryState query={bills} /> : !rows?.length ?
            <EmptyState title={t(needle || unpaid || selected || bill ? "bills.none" : "bills.empty")} /> :
            <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">
              {rows.map(b => {
                const pending = api.supplierBills.pendingPayment(b.id);
                const payable = b.remainingAmount > 0 && !b.needsReview;
                const overdue = b.remainingAmount > 0 && b.dueDate && b.dueDate < today;
                return <li key={b.id} className="grid min-w-0 grid-cols-1 items-center gap-x-4 gap-y-2 p-3 [overflow-wrap:anywhere] sm:px-4 [@container(min-width:38rem)]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold"><bdi>{b.supplierName}</bdi></h2>
                      <StatusPill tone={overdue ? "danger" : b.status === "paid" ? "success" : "neutral"}>
                        {t(overdue ? "bills.statusOverdue" : b.status === "paid" ? b.creditedAmount ? "supplier.settled" : "bills.statusPaid" : b.status === "partial" ? "bills.statusPartial" : "bills.statusUnpaid")}
                      </StatusPill>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      <bdi>{b.invoiceNumber || t(b.purchaseReceiptId ? "bills.source" : "bills.noReference")}</bdi>
                      {" · "}{formatDate(b.createdAt, locale, zone)}
                      {b.dueDate && " · " + t("bills.dueDate") + " " + formatDate(b.dueDate, locale)}
                    </p>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 [&>button]:whitespace-normal">
                    <div className="me-auto"><p className="text-sm text-muted-foreground">{t("bills.remaining")}</p><bdi className="num text-xl font-bold">{money(b.remainingAmount)}</bdi></div>
                    {payable && available.has(b.supplierId) &&
                      <Button variant="secondary" onClick={() => setCreditBill(b)}>{t("supplier.use")}</Button>}
                    {(pending || payable) && <Button onClick={() => setPaying(b)}>
                      {t(pending ? "bills.reviewPayment" : "bills.payNow")}
                    </Button>}
                  </div>
                  {b.needsReview && <p className="text-sm text-destructive col-span-full">{t("purchase.review")}</p>}
                  <details className="col-span-full">
                    <summary className="min-h-11 cursor-pointer py-2 text-sm tabular-nums">
                      {t("common.total")} <bdi className="num font-medium">{money(b.totalAmount)}</bdi>
                      {" · "}{t("bills.paid")} <bdi className="num font-medium">{money(b.paidAmount)}</bdi>
                      {!!b.creditedAmount && <span> · {t("bills.credited")} <bdi>{money(b.creditedAmount)}</bdi></span>}
                    </summary>
                    {b.note && <p>{b.note}</p>}
                    {b.purchaseOrderId && <Button variant="link" className="px-0" asChild>
                      <Link to={"/purchase-orders?purchase=" + b.purchaseOrderId}>{t("supplier.openOrder")}</Link>
                    </Button>}
                    {!!b.credits?.length && <h3 className="mt-2 text-sm font-semibold">{t("supplier.creditHistory")}</h3>}
                    {b.credits?.map(c => <div key={c.id} className="flex flex-wrap justify-between gap-2 border-t py-2 text-sm">
                      <span>{formatDate(c.createdAt, locale, zone)} · {t("supplier.creditFrom")} <bdi>{c.invoiceNumber}</bdi></span>
                      <bdi className="num">{money(c.amount)}</bdi>
                    </div>)}
                    <PaymentHistory bill={b} blocked={!!pending || bills.fetchStatus !== "idle"} />
                  </details>
                </li>;
              })}
            </ul>}
        </section>
        <aside className="min-w-0 divide-y rounded-2xl bg-card">
          <h2 ref={supplierList} tabIndex={-1} className="flex scroll-mt-3 items-center gap-2 p-4 text-lg font-semibold"><Users className="size-4" />{t("suppliers.title")}</h2>
          {suppliers.isError || suppliers.isPending ? <QueryState query={suppliers} /> : !vendors?.length ?
            <p className="p-4 text-sm text-muted-foreground">{t(needle ? "suppliers.none" : "suppliers.empty")}</p> : vendors.map(s =>
              <div key={s.id} className="flex min-w-0 items-center gap-1 pe-2">
                <button aria-current={selected?.id === s.id} className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl p-3 text-start hover:bg-muted aria-[current=true]:bg-primary-soft" onClick={() => {
                  focusBill(); setSelected(s); setSearch(""); setUnpaid(false);
                  billList.current?.focus({ preventScroll: true });
                  billList.current?.scrollIntoView({ block: "start" });
                }}>
                  <span className="min-w-0 [overflow-wrap:anywhere]"><bdi className="block font-medium">{s.name}</bdi>
                    {bills.isSuccess && <bdi className="num text-sm text-muted-foreground">{money((balances.get(s.id) ?? 0) / 100)}</bdi>}
                    {available.has(s.id) && <span className="block text-sm">{t("supplier.available")} <bdi>
                      {money((available.get(s.id) ?? 0) / 100)}
                    </bdi></span>}</span>
                  <ChevronRight className="size-4 shrink-0 rtl:rotate-180" />
                </button>
                <Button variant="ghost" size="icon" className="shrink-0" aria-label={t("suppliers.edit") + " · " + s.name} onClick={() => edit(s)}><Pencil /></Button>
              </div>)}
        </aside>
      </div>
      {editor && <SupplierEditor supplier={editor === "new" ? undefined : editor} onClose={() => edit(undefined)}
        onSave={row => { if (selected?.id === row.id) setSelected(row); }} />}
      {creating && <BillDialog suppliers={suppliers.data ?? []} selected={selected?.id} onClose={() => setCreating(false)} />}
      {creditBill && <ApplyCredit bill={creditBill} onClose={() => setCreditBill(undefined)}
        credits={(credits.data ?? []).filter(c => c.supplierId === creditBill.supplierId)} />}
      {paying && <BillPayment bill={paying} onClose={() => setPaying(undefined)} />}
    </PageContainer>
  );
}
