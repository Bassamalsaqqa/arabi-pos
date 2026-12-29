import type { CollectionFilters, CollectionPage, CollectionRow, InvoiceEvent } from "@/types/platform";
import { validDay } from "@/utils/billing";
import { signedEventAmount } from "@/utils/companyBalance";
import { addDays, defaultTimeZone, storeDay } from "@/utils/storeTime";
import { platformInvoices, tenants } from "./mockData";
import { invalid } from "./platformActivity";
import { summaryInvoices } from "./platformInvoices";
import { ok } from "./_utils";

function posting(event: InvoiceEvent, from: string, to: string) {
  if (event.currency !== "ILS" || event.date < from || event.date > to) return;
  const { kind } = event;
  if (kind !== "payment" && kind !== "refund" && kind !== "payment_reversed") return;
  return { kind, cents: Math.round(signedEventAmount(event) * 100) } as const;
}

export function netCollected(from: string, to: string) {
  let cents = 0;
  for (const bill of summaryInvoices(platformInvoices)) {
    for (const event of bill.events) cents += posting(event, from, to)?.cents ?? 0;
  }
  return cents / 100;
}

export async function collections(filters: CollectionFilters): Promise<CollectionPage> {
  if (Object.keys(filters).some(key => !["tenantId", "from", "to", "limit", "before"].includes(key))) invalid("scope");
  const asOf = storeDay();
  const { tenantId, from = asOf.slice(0, 8) + "01", to = asOf, limit = 25, before } = filters;
  if ((filters.from === undefined) !== (filters.to === undefined) || !validDay(from) || !validDay(to)
    || to < from || to > asOf || addDays(from, 30) < to) invalid("to");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) invalid("limit");
  const shops = new Map(tenants.map(shop => [shop.id, shop]));
  const company = tenantId === undefined ? null : shops.get(tenantId) ?? invalid("tenantId");
  const bills = summaryInvoices(platformInvoices).filter(bill => !company || bill.tenantId === company.id);
  const sources = new Map(bills.flatMap(bill => bill.events.map(event => [event.id, bill] as const)));
  const entries: CollectionRow[] = [];
  let cents = 0;
  for (const bill of bills) {
    const shop = shops.get(bill.tenantId);
    for (const event of bill.events) {
      const entry = posting(event, from, to);
      if (!entry) continue;
      cents += entry.cents;
      const prior = event.relatedPaymentId ? sources.get(event.relatedPaymentId) : undefined;
      const source = prior?.tenantId === bill.tenantId ? prior : null;
      entries.push({
        id: event.id, kind: entry.kind, date: event.date, amount: entry.cents / 100, method: event.method ?? null,
        recordedAt: event.recordedAt, tenantId: bill.tenantId, invoiceId: bill.id, invoiceNumber: bill.invoiceNumber,
        name: shop?.name ?? null, nameAr: shop?.nameAr ?? null, companyCode: shop?.companyCode ?? null,
        relatedPaymentId: source ? event.relatedPaymentId : null, relatedInvoiceId: source?.id ?? null,
        relatedInvoiceNumber: source?.invoiceNumber ?? null,
      });
    }
  }
  entries.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const scope = [from, to, tenantId ?? "all", ""].join(":");
  const start = before === undefined ? 0 : entries.findIndex(row => scope + row.id === before) + 1;
  if (before !== undefined && !start) invalid("before");
  const rows = entries.slice(start, start + limit);
  return ok<CollectionPage>({
    asOf, from, to, timezone: defaultTimeZone, currency: "ILS", count: entries.length, collected: cents / 100, rows,
    company: company && {
      id: company.id, name: company.name, nameAr: company.nameAr, companyCode: company.companyCode, isPractice: company.isPractice ?? false,
    },
    nextCursor: start + limit < entries.length ? scope + rows[rows.length - 1].id : null,
  });
}
