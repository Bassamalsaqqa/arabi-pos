import { lineCost, margin, totalCost } from "./costs.mock";
import type { CurrentBalances, DailySalesSummary, Order, PaymentMethod, ReportEntry, ReportEntryType, PageResult, ReportException, ReportSummary, SalesRangeReport } from "@/types";
import { cents } from "@/features/pos/utils/cart";
import { addDays } from "@/utils/storeTime";
import { orders, expenses, products, categories, customers, customerDebts, supplierBills, cashSessions, users, stockMovements, inventoryTransfers } from "./mockData";
import { getCurrentStore, getCurrentStoreId, ok } from "./_utils";
import { branchDay, mockCsv, postingSign } from "./receipts.mock";

export interface ReportCsvExport {
  filename: string;
  content: string | Blob;
}

const sum = (values: number[]) => values.reduce((n, value) => n + cents(value), 0) / 100;
const methods = ["cash", "card", "debt", "store_credit"] as const;

function currentBalances(): CurrentBalances {
  const sid = getCurrentStoreId();
  const active = products.filter(p => p.storeId === sid && p.active);
  return {
    activeProducts: active.length,
    lowStock: active.filter(p => p.trackStock && (p.stockQty ?? 0) <= (p.lowStockThreshold ?? 0)).length,
    outstandingBills: sum(supplierBills.filter(b => b.storeId === sid).map(b => b.remainingAmount)),
    customerDebt: sum(customers.filter(c => c.storeId === sid).map(c => c.totalDebt)),
  };
}

function documents(from: string, to: string, type: ReportEntryType): ReportEntry[] {
  const sid = getCurrentStoreId();
  const includes = (at: string) => branchDay(at) >= from && branchDay(at) <= to;
  if (type === "supplier") {
    return supplierBills.filter(b => b.storeId === sid).flatMap(b => b.payments.filter(p => includes(p.paidAt)).map(p => ({
      id: p.id, documentId: b.id, label: b.supplierName, reference: b.invoiceNumber, postedAt: p.paidAt,
      amount: p.amount, method: p.method, reversed: !!p.reversalOfId,
    })));
  }
  if (type === "collection" || type === "cash_collection") {
    return customerDebts.filter(d => d.storeId === sid && includes(d.createdAt) &&
      (type === "collection" || d.method === "cash") &&
      (d.source === "collection" || d.source === "collection_reversal" || d.source === "collection_correction" || (!d.source && !d.orderId && d.type === "payment")))
      .map(d => {
        const correction = d.source === "collection_correction";
        const reversed = correction || d.source === "collection_reversal" || !!d.reversalOfId;
        return {
          id: d.id, documentId: d.customerId, label: d.customerName, reference: d.referenceNumber, postedAt: d.createdAt,
          amount: reversed ? -d.amount : d.amount, method: d.method, reversed, correction,
        };
      });
  }
  return expenses.filter(e => e.storeId === sid).flatMap(e => {
    const entry = { id: e.id, documentId: e.id, label: e.category, reference: e.reference, postedAt: e.createdAt,
      amount: e.amount, method: e.paymentMethod, reversed: false };
    const rows = includes(e.createdAt) ? [entry] : [];
    if (e.reversedAt && includes(e.reversedAt)) rows.push({ ...entry, id: "undo-" + e.id, amount: -e.amount, reversed: true, postedAt: e.reversedAt });
    return rows;
  });
}

function netInventoryLosses(sid: string, includes: (at: string) => boolean) {
  const costs = stockMovements
    .filter(m => m.storeId === sid && (m.reason === "damage" || m.reason === "waste" ||
      (m.reason === "correction" && (m.referenceType === "manual" || m.referenceType === "stock_count"))) &&
      includes(m.createdAt))
    .map(m => lineCost(m, -Math.round(m.delta * 1000)));

  // A destination can report damage, but the sending branch bears the loss at dispatch cost.
  for (const transfer of inventoryTransfers) {
    if (transfer.sourceStoreId !== sid || !transfer.sentAt) continue;
    for (const event of transfer.resolutions) {
      if ((event.action !== "damaged" && event.action !== "missing") || !includes(event.createdAt)) continue;
      const item = transfer.items.find(row => row.id === event.itemId);
      costs.push(item ? lineCost(item, Math.round(event.quantity * 1000)) : null);
    }
  }
  const loss = totalCost(costs);
  return { inventoryLosses: loss === null ? null : loss / 100, hasInventoryAdjustments: costs.length > 0 };
}

function period(from: string, to: string) {
  const sid = getCurrentStoreId();
  const zone = getCurrentStore()?.settings?.localization.timezone ?? "Asia/Hebron";
  const includes = (at?: string) => !!at && branchDay(at) >= from && branchDay(at) <= to;
  const storeOrders = orders.filter(o => o.storeId === sid);
  const entries = storeOrders.map(o => ({ o, sign: postingSign(o, from, to) })).filter(row => row.sign);
  const sales = entries.flatMap(({ o, sign }) => !o.refundOfOrderId && sign > 0 ? [o] : []);
  const refunds = entries.flatMap(({ o }) => o.refundOfOrderId ? [o] : []);
  const voids = storeOrders.filter(o => o.status === "voided" && includes(o.voidedAt));
  const collections = documents(from, to, "collection");
  const supplierPayments = documents(from, to, "supplier");
  const expensesPosted = documents(from, to, "expense");
  const collected = (method?: string) => sum(collections.filter(d => !method || (d.method ?? "unknown") === method)
    .map(d => d.amount));
  const tender = (docs: Order[], method: PaymentMethod) => sum(docs.flatMap(o => o.payments.filter(p => p.method === method).map(p => p.amount)));
  const payments = methods.map(method => ({ method, amount: sum(entries.map(({ o, sign }) => sign * tender([o], method))) }));
  const grossSales = sum(sales.map(o => o.total));
  const expenseAmount = sum(expensesPosted.map(e => e.amount));
  const lines = entries.flatMap(({ o, sign }) => o.items.map(item => {
    const units = sign * Math.round(item.quantity * 1000);
    const recover = !o.refundOfOrderId || (item.returnDisposition === "restock" && item.stockTracked === true);
    const cost = lineCost(item, recover ? units : 0);
    return { item, units, cost, amount: sign * (cents(item.lineTotal) - cents(item.discountShare ?? 0)) };
  }));
  const grossMargin = margin(lines);
  const { inventoryLosses, hasInventoryAdjustments } = netInventoryLosses(sid, includes);
  const estimatedProfit = grossMargin === null ? null : (cents(grossMargin) - cents(expenseAmount)) / 100;
  const summary: ReportSummary = {
    grossSales, netSales: sum(entries.map(({ o, sign }) => o.total * sign)), orderCount: sales.length,
    averageOrderValue: sales.length ? Math.round(cents(grossSales) / sales.length) / 100 : 0,
    refundAmount: -sum(refunds.map(o => o.total)) || 0, refundCount: refunds.length,
    voidAmount: sum(voids.map(o => o.total)), voidCount: voids.length,
    priorVoidAmount: sum(entries.filter(e => e.sign < 0).map(e => e.o.total)),
    discountAmount: sum(sales.map(o => o.discount)), expenseAmount, grossMargin,
    estimatedProfit, inventoryLosses,
    estimatedProfitAfterLosses: estimatedProfit === null || inventoryLosses === null ? null
      : (cents(estimatedProfit) - cents(inventoryLosses)) / 100,
    costLines: lines.length, costKnownLines: lines.filter(row => row.cost !== null).length,
    cashReceived: tender(sales,"cash"), cashReturned: Math.abs(tender(refunds,"cash")),
    expenseCount: expensesPosted.length, collectionCount: collections.length,
    debtAdded: tender(sales,"debt"), debtReturned: Math.abs(tender(refunds,"debt")),
    creditRedeemed: tender(sales,"store_credit"), creditIssued: Math.abs(tender(refunds,"store_credit")),
    collections: collected(), cashCollected: collected("cash"), cardCollected: collected("card"),
    transferCollected: collected("transfer"), unclassifiedCollected: collected("unknown"),
    supplierPaymentCount: supplierPayments.length, supplierPayments: sum(supplierPayments.map(p => p.amount)),
  };
  const group = <T,>(all: T[], key: (row: T) => string) => {
    const map = new Map<string, T[]>();
    for (const row of all) {
      const id = key(row);
      const bucket = map.get(id) ?? [];
      bucket.push(row);
      map.set(id, bucket);
    }
    return [...map.entries()];
  };
  const byCategoryId = new Map(categories.filter(c => c.storeId === sid).map(c => [c.id, c]));
  const byItem = (category: boolean) => group(lines, ({ item }) => category
    ? item.categoryIdSnapshot ?? "name:" + (item.categoryNameSnapshot ?? "") : item.productId)
    .map(([, rows]) => {
      const { item } = rows.reduce((a, b) => a.item.id > b.item.id ? a : b);
      const id = category ? item.categoryIdSnapshot ?? "" : item.productId;
      const current = category && id ? byCategoryId.get(id) : undefined;
      const translation = current && rows.every(r => r.item.categoryNameSnapshot === current.name) ? current.nameAr : undefined;
      const unit = item.unit && ["piece", "box", "kg", "liter"].includes(item.unit)
        && rows.every(r => r.item.unit === item.unit) ? item.unit : null;
      return { id, name: category ? item.categoryNameSnapshot ?? "" : item.name, nameAr: category ? translation : item.nameAr, unit,
        quantity: unit ? rows.reduce((n, r) => n + r.units, 0) / 1000 : null,
        sales: rows.reduce((n, r) => n + r.amount, 0) / 100, margin: margin(rows) };
    }).sort((a,b) => b.sales - a.sales);
  const reasons = new Map<string, SalesRangeReport["discounts"][number]>();
  const discount = (reasonCode: SalesRangeReport["discounts"][number]["reasonCode"], amount: number) => {
    if (!amount) return;
    const row = reasons.get(reasonCode);
    reasons.set(reasonCode, { reasonCode, amount: sum([row?.amount ?? 0, amount]), count: (row?.count ?? 0) + 1 });
  };
  for (const sale of sales) {
    for (const item of sale.items) discount(item.discount?.reasonCode ?? "unclassified", item.lineDiscount ?? 0);
    discount(sale.orderDiscount?.reasonCode ?? "unclassified", sale.discount - sum(sale.items.map(i => i.lineDiscount ?? 0)));
  }
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" });
  const performance = (rows: typeof entries) => ({
    orders: rows.filter(({o, sign}) => sign > 0 && !o.refundOfOrderId).length, sales: sum(rows.map(e => e.sign * e.o.total)),
  });
  return {
    summary, payments, hasInventoryAdjustments, products: byItem(false), categories: byItem(true),
    hours: group(entries, ({o,sign}) => hour.format(new Date(sign < 0 ? o.voidedAt! : o.createdAt)) + ":00")
      .map(([hour, rows]) => ({ hour, ...performance(rows) })).sort((a,b) => a.hour.localeCompare(b.hour)),
    cashiers: group(entries, e => e.o.cashierId).map(([cashierId, rows]) => ({
      cashierId, name: rows.reduce((a, b) => a.o.id > b.o.id ? a : b).o.cashierName || users.find(u => u.id === cashierId)?.name || "", ...performance(rows),
      refunds: rows.filter(e => e.o.refundOfOrderId).length, discountAmount: sum(rows.filter(e => e.sign > 0).map(e => e.o.discount)),
    })),
    discounts: [...reasons.values()],
  };
}

function rangeReport(from: string, to: string, dashboard = false): SalesRangeReport {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new Error("Invalid report period");
  const previous = { from: addDays(from, -days), to: addDays(from, -1), days };
  const report = period(from, to);
  const prior = period(previous.from, previous.to).summary;
  const changes = Object.fromEntries(Object.entries(report.summary).map(([key, value]) => {
    const baseline = prior[key as keyof ReportSummary];
    return [key, !baseline || value == null ? null : Math.round((value - baseline) / Math.abs(baseline) * 10000) / 100];
  })) as SalesRangeReport["comparison"]["changes"];
  const items: ReportException[] = [];
  const sid = getCurrentStoreId();
  function flag(type: ReportException["type"], entityId: string, label: string | undefined, value: number, high: boolean,
    occurredAt?: string, stock?: Pick<ReportException, "unit" | "nameAr">) {
    items.push({ id: type + entityId, entityId, type, value, label, ...stock, severity: high ? "high" : "medium", occurredAt,
      scope: ["negative_stock","customer_debt","overdue_bill"].includes(type) ? "current" : "period" });
  }
  for (const o of orders.filter(o => o.storeId === sid && postingSign(o,from,to) > 0)) {
    const percent = 100 * o.discount / o.subtotal;
    if (dashboard && o.refundOfOrderId) continue;
    if (o.refundOfOrderId) flag("refund", o.id, o.receiptNumber, -o.total, false, o.createdAt);
    else if (percent > (getCurrentStore()?.settings?.discounts.cashierMaxPercent ?? 10)) flag("high_discount",o.id,o.receiptNumber,percent,false,o.createdAt);
  }
  for (const s of cashSessions.filter(s => s.storeId === sid && s.closedAt && branchDay(s.closedAt) >= from && branchDay(s.closedAt) <= to)) {
    if (s.difference) flag("cash_variance", s.id, s.closedByName, s.difference, Math.abs(s.difference) >= 5, s.closedAt);
  }
  const current = to === branchDay() ? currentBalances() : null;
  if (current) {
    for (const c of customers.filter(c => c.storeId === sid && c.totalDebt)) flag("customer_debt", c.id, c.name, c.totalDebt, false);
    for (const p of products.filter(p => p.storeId === sid && p.trackStock && (p.stockQty ?? 0) < 0)) {
      flag("negative_stock", p.id, p.name, p.stockQty!, true, undefined, { unit: p.unit, nameAr: p.nameAr });
    }
    for (const b of supplierBills.filter(b => b.storeId === sid && b.remainingAmount > 0 && b.dueDate && b.dueDate < branchDay())) {
      flag("overdue_bill", b.id, b.supplierName, b.remainingAmount, true, b.dueDate);
    }
  }
  const high = items.filter(i => i.severity === "high").length;
  return { asOf: new Date().toISOString(), range: { from, to, days }, ...report, current,
    comparison: { range: previous, summary: prior, changes }, exceptions: { items, counts: { high, medium: items.length - high, total: items.length } } };
}

function summaryCsv(from: string, to: string, daily = false) {
  const report = rangeReport(from,to);
  const breakdown = (section: "products" | "categories") => [
    [], [section], ["id", "name", "quantity", "sales", "margin", "nameAr", "unit"],
    ...report[section].map(p => [p.id, p.name, p.quantity, p.sales.toFixed(2), p.margin?.toFixed(2), p.nameAr, p.unit]),
  ];
  return ok(mockCsv("sales-" + from + "-" + to + ".csv", [["metric","value"],
    ...Object.entries(report.summary).map(([key, value]) => [key, value == null || /Count|Lines/.test(key) ? value : { money: value }]),
    [], ["method", "amount"], ...report.payments.map(p => [p.method,p.amount.toFixed(2)]),
    ...(daily ? [
      [], ["productId", "name", "quantity", "total", "nameAr", "unit"],
      ...report.products.map(p => [p.id, p.name, p.quantity, p.sales.toFixed(2), p.nameAr, p.unit]),
    ] : [
      ...breakdown("products"), ...breakdown("categories"),
      [], ["exceptions"], ["type", "severity", "entityId", "label", "value", "occurredAt", "scope", "nameAr", "unit"],
      ...report.exceptions.items.map(e => [e.type, e.severity, e.entityId, e.label,
        e.type === "negative_stock" ? e.value : e.value.toFixed(2), e.occurredAt, e.scope, e.nameAr, e.unit]),
    ]),
  ]));
}

export const reportsApi = {
  ask: async (): Promise<never> => { throw new Error("Questions require a connected branch"); },
  daily: (date = branchDay()) => {
    const { summary, products, payments, discounts } = period(date, date);
    return ok<DailySalesSummary>({
      date, summary, asOf: new Date().toISOString(), current: date === branchDay() ? currentBalances() : null,
      totalSales: summary.netSales, totalOrders: summary.orderCount, totalCredit: payments[3].amount, totalCash: payments[0].amount,
      totalCard: payments[1].amount, totalDebt: payments[2].amount, totalDiscount: summary.discountAmount,
      totalExpenses: summary.expenseAmount, estimatedProfit: summary.estimatedProfit,
      inventoryLosses: summary.inventoryLosses, estimatedProfitAfterLosses: summary.estimatedProfitAfterLosses,
      topProducts: products.slice(0,5).map(p => ({ productId: p.id, name: p.name, nameAr: p.nameAr, unit: p.unit, quantity: p.quantity, total: p.sales })),
      discountBreakdown: discounts,
    });
  },
  csv: (date = branchDay()) => summaryCsv(date, date, true),
  exceptions: (date: string) => ok(rangeReport(date, date, true).exceptions),
  range: (from: string, to: string) => ok(rangeReport(from,to)),
  entries: (from: string, to: string, type: ReportEntryType, cursor?: string) => {
    const offset = Number(cursor) || 0;
    const rows = documents(from, to, type).sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.id.localeCompare(a.id));
    return ok<PageResult<ReportEntry>>({ rows: rows.slice(offset, offset + 40), nextCursor: rows.length > offset + 40 ? String(offset + 40) : null });
  },
  rangeCsv: (from: string, to: string) => summaryCsv(from, to),
  accountantCsv: async (): Promise<ReportCsvExport> => { throw new Error("Accounting files require a connected branch"); },
};
