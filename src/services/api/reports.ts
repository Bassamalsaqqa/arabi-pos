import type { DailySalesSummary, ReportSummary, SalesRangeReport } from "@/types";
import { orders, expenses, products, categories, customers, supplierBills, cashSessions, stores, users } from "./mockData";
import { getCurrentStoreId, isSameDay, ok } from "./_utils";

export interface ReportCsvExport {
  filename: string;
  content: string;
}

function csvEscape(value: string | number): string {
  const safe = typeof value === "string" && /^[=+\-@]/.test(value.trimStart()) ? `'${value}` : String(value);
  return `"${safe.replace(/"/g, '""')}"`;
}

export const reportsApi = {
  daily: (date: Date = new Date()) => {
    const sid = getCurrentStoreId();
    const dayOrders = orders.filter((o) => o.storeId === sid && isSameDay(o.createdAt, date));
    const dayExpenses = expenses.filter((e) => e.storeId === sid && isSameDay(e.createdAt, date));

    const totalSales = dayOrders.reduce((s, o) => s + o.total, 0);
    const totalDiscount = dayOrders.reduce((s, o) => s + o.discount, 0);
    const totalCash = dayOrders.flatMap((o) => o.payments).filter((p) => p.method === "cash").reduce((s, p) => s + p.amount, 0);
    const totalCard = dayOrders.flatMap((o) => o.payments).filter((p) => p.method === "card").reduce((s, p) => s + p.amount, 0);
    const totalDebt = dayOrders.flatMap((o) => o.payments).filter((p) => p.method === "debt").reduce((s, p) => s + p.amount, 0);
    const totalExpenses = dayExpenses.reduce((s, e) => s + e.amount, 0);

    // Estimated profit = sum( (price - cost) * qty ) - expenses
    let grossMargin = 0;
    for (const o of dayOrders) {
      for (const it of o.items) {
        const p = products.find((x) => x.id === it.productId);
        const cost = p?.cost ?? 0;
        grossMargin += (it.unitPrice - cost) * it.quantity;
      }
    }
    const estimatedProfit = grossMargin - totalExpenses;

    const counter: Record<string, { productId: string; name: string; quantity: number; total: number }> = {};
    for (const o of dayOrders) {
      for (const it of o.items) {
        const k = it.productId;
        if (!counter[k]) counter[k] = { productId: k, name: it.name, quantity: 0, total: 0 };
        counter[k].quantity += it.quantity;
        counter[k].total += it.lineTotal;
      }
    }
    const topProducts = Object.values(counter).sort((a, b) => b.quantity - a.quantity).slice(0, 5);
    const reasons = new Map<string, { reasonCode: NonNullable<DailySalesSummary["discountBreakdown"]>[number]["reasonCode"]; amount: number; count: number }>();
    for (const order of dayOrders) {
      if (order.orderDiscount) {
        const row = reasons.get(order.orderDiscount.reasonCode) ?? { reasonCode: order.orderDiscount.reasonCode, amount: 0, count: 0 };
        const lineDiscount = order.items.reduce((sum, item) => sum + (item.lineDiscount || 0), 0);
        row.amount += Math.max(0, order.discount - lineDiscount);
        row.count += 1;
        reasons.set(row.reasonCode, row);
      }
      for (const item of order.items) {
        if (!item.discount) continue;
        const row = reasons.get(item.discount.reasonCode) ?? { reasonCode: item.discount.reasonCode, amount: 0, count: 0 };
        row.amount += item.lineDiscount || 0;
        row.count += 1;
        reasons.set(row.reasonCode, row);
      }
    }

    const summary: DailySalesSummary = {
      date: date.toISOString(),
      totalSales,
      totalOrders: dayOrders.length,
      totalCash, totalCard, totalDebt, totalDiscount, totalExpenses,
      estimatedProfit,
      topProducts,
      discountBreakdown: [...reasons.values()],
    };
    return ok(summary);
  },
  csv: async (date: Date = new Date()) => {
    const summary = await reportsApi.daily(date);
    const rows: Array<Array<string | number>> = [
      ["metric", "value"],
      ...(["totalSales", "totalOrders", "totalCash", "totalCard", "totalDebt", "totalDiscount", "totalExpenses", "estimatedProfit"] as const)
        .map((metric) => [metric, summary[metric]]),
      [],
      ["productId", "name", "quantity", "total"],
      ...summary.topProducts.map((product) => [product.productId, product.name, product.quantity, product.total]),
      [],
      ["discountReasonCode", "count", "amount"],
      ...summary.discountBreakdown.map((discount) => [discount.reasonCode, discount.count, discount.amount]),
    ];
    return ok<ReportCsvExport>({
      filename: `daily-report-${date.toISOString().slice(0, 10)}.csv`,
      content: `\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\r\n")}`,
    });
  },
  range: (from: string, to: string) => ok(buildRangeReport(from, to)),
  rangeCsv: async (from: string, to: string) => {
    const report = buildRangeReport(from, to);
    const rows: Array<Array<string | number | null | undefined>> = [
      ["from", from, "to", to],
      [],
      ["metric", "value", "previous", "changePercent"],
      ...Object.entries(report.summary).map(([metric, value]) => [
        metric, value, report.comparison.summary[metric as keyof ReportSummary],
        report.comparison.changes[metric as keyof ReportSummary],
      ]),
      [],
      ["products"],
      ["id", "name", "quantity", "sales", "margin"],
      ...report.products.map((row) => [row.id, row.name, row.quantity, row.sales, row.margin]),
      [],
      ["exceptions"],
      ["type", "severity", "entityId", "value", "occurredAt"],
      ...report.exceptions.items.map((row) => [row.type, row.severity, row.entityId, row.value, row.occurredAt]),
    ];
    return ok<ReportCsvExport>({
      filename: `sales-report-${from}-${to}.csv`,
      content: `\uFEFF${rows.map((row) => row.map((value) => csvEscape(value ?? "")).join(",")).join("\r\n")}`,
    });
  },
};

function buildRangeReport(from: string, to: string): SalesRangeReport {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T23:59:59.999`);
  const days = Math.round((new Date(`${to}T00:00:00`).getTime() - start.getTime()) / 86400000) + 1;
  const previousEnd = new Date(start.getTime() - 86400000);
  const previousStart = new Date(previousEnd.getTime() - (days - 1) * 86400000);
  const current = buildPeriod(start, end);
  const previous = buildPeriod(previousStart, new Date(previousEnd.setHours(23, 59, 59, 999)));
  const changes = Object.fromEntries(Object.entries(current.summary).map(([key, value]) => {
    const prior = previous.summary[key as keyof ReportSummary];
    return [key, prior === 0 ? (value === 0 ? 0 : null) : Math.round(((value - prior) / Math.abs(prior)) * 10000) / 100];
  })) as SalesRangeReport["comparison"]["changes"];
  const sid = getCurrentStoreId();
  const exceptionItems: SalesRangeReport["exceptions"]["items"] = [];
  for (const session of cashSessions.filter((row) => row.storeId === sid && row.status === "closed" && Math.abs(row.difference ?? 0) >= 0.01)) {
    exceptionItems.push({ id: `cash_variance-${session.id}`, type: "cash_variance", severity: Math.abs(session.difference ?? 0) >= 5 ? "high" : "medium", entityId: session.id, value: session.difference ?? 0, occurredAt: session.closedAt });
  }
  for (const product of products.filter((row) => row.storeId === sid && row.trackStock && (row.stockQty ?? 0) < 0)) {
    exceptionItems.push({ id: `negative_stock-${product.id}`, type: "negative_stock", severity: "high", entityId: product.id, value: product.stockQty ?? 0 });
  }
  for (const order of current.rangeOrders.filter((row) => row.refundOfOrderId)) {
    exceptionItems.push({ id: `refund-${order.id}`, type: "refund", severity: "medium", entityId: order.id, value: Math.abs(order.total), occurredAt: order.createdAt });
  }
  const cashierMaxPercent = stores.find((row) => row.id === sid)?.settings?.discounts.cashierMaxPercent ?? 10;
  for (const order of current.rangeOrders.filter((row) => !row.refundOfOrderId && row.subtotal > 0 && (row.discount / row.subtotal) * 100 > cashierMaxPercent)) {
    exceptionItems.push({
      id: `high_discount-${order.id}`,
      type: "high_discount",
      severity: "medium",
      entityId: order.id,
      value: Math.round((order.discount / order.subtotal) * 10000) / 100,
      occurredAt: order.createdAt,
    });
  }
  for (const customer of customers.filter((row) => row.storeId === sid && row.totalDebt > 0)) {
    exceptionItems.push({ id: `customer_debt-${customer.id}`, type: "customer_debt", severity: "medium", entityId: customer.id, value: customer.totalDebt });
  }
  for (const bill of supplierBills.filter((row) => row.storeId === sid && row.status !== "paid" && row.dueDate && new Date(row.dueDate) < new Date())) {
    exceptionItems.push({ id: `overdue_bill-${bill.id}`, type: "overdue_bill", severity: "high", entityId: bill.id, value: bill.remainingAmount, occurredAt: bill.dueDate });
  }

  return {
    range: { from, to, days },
    ...current.report,
    comparison: {
      range: { from: previousStart.toISOString().slice(0, 10), to: previousEnd.toISOString().slice(0, 10), days },
      summary: previous.summary,
      changes,
    },
    exceptions: {
      items: exceptionItems,
      counts: {
        high: exceptionItems.filter((row) => row.severity === "high").length,
        medium: exceptionItems.filter((row) => row.severity === "medium").length,
        total: exceptionItems.length,
      },
    },
  };
}

function buildPeriod(start: Date, end: Date) {
  const sid = getCurrentStoreId();
  const rangeOrders = orders.filter((order) => order.storeId === sid && new Date(order.createdAt) >= start && new Date(order.createdAt) <= end);
  const financial = rangeOrders.filter((order) => order.status !== "voided");
  const sales = financial.filter((order) => !order.refundOfOrderId);
  const refunds = financial.filter((order) => order.refundOfOrderId);
  const rangeExpenses = expenses.filter((expense) => expense.storeId === sid && new Date(expense.createdAt) >= start && new Date(expense.createdAt) <= end);
  const itemRows = financial.flatMap((order) => order.items.map((item) => ({ order, item, product: products.find((product) => product.id === item.productId) })));
  const margin = itemRows.reduce((sum, row) => sum + (row.item.lineTotal - (row.item.lineDiscount ?? 0) - (row.product?.cost ?? 0) * row.item.quantity), 0);
  const expenseAmount = rangeExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const summary: ReportSummary = {
    netSales: financial.reduce((sum, order) => sum + order.total, 0),
    grossSales: sales.reduce((sum, order) => sum + order.total, 0),
    orderCount: sales.length,
    averageOrderValue: sales.length ? sales.reduce((sum, order) => sum + order.total, 0) / sales.length : 0,
    discountAmount: sales.reduce((sum, order) => sum + order.discount, 0),
    refundAmount: Math.abs(refunds.reduce((sum, order) => sum + order.total, 0)),
    refundCount: refunds.length,
    voidAmount: rangeOrders.filter((order) => order.status === "voided").reduce((sum, order) => sum + order.total, 0),
    voidCount: rangeOrders.filter((order) => order.status === "voided").length,
    expenseAmount,
    grossMargin: margin,
    estimatedProfit: margin - expenseAmount,
  };
  const breakdown = <T extends { key: string; id?: string; name: string }>(rows: T[]) => Object.values(rows.reduce<Record<string, T & { quantity: number; sales: number; margin: number }>>((acc, row) => {
    const existing = acc[row.key] ?? { ...row, quantity: 0, sales: 0, margin: 0 };
    const related = itemRows.filter((itemRow) => (row.id ? itemRow.item.productId === row.id : false));
    existing.quantity = related.reduce((sum, itemRow) => sum + itemRow.item.quantity, 0);
    existing.sales = related.reduce((sum, itemRow) => sum + itemRow.item.lineTotal - (itemRow.item.lineDiscount ?? 0), 0);
    existing.margin = related.reduce((sum, itemRow) => sum + itemRow.item.lineTotal - (itemRow.item.lineDiscount ?? 0) - (itemRow.product?.cost ?? 0) * itemRow.item.quantity, 0);
    acc[row.key] = existing;
    return acc;
  }, {})).filter((row) => row.quantity !== 0);
  const productRows = [...new Map(itemRows.map((row) => [row.item.productId, { key: row.item.productId, id: row.item.productId, name: row.item.name }])).values()];
  const productsReport = breakdown(productRows).map(({ key: _key, ...row }) => row);
  const categoryReport = categories.filter((category) => category.storeId === sid).map((category) => {
    const related = itemRows.filter((row) => row.product?.categoryId === category.id);
    return {
      id: category.id, name: category.name,
      quantity: related.reduce((sum, row) => sum + row.item.quantity, 0),
      sales: related.reduce((sum, row) => sum + row.item.lineTotal - (row.item.lineDiscount ?? 0), 0),
      margin: related.reduce((sum, row) => sum + row.item.lineTotal - (row.item.lineDiscount ?? 0) - (row.product?.cost ?? 0) * row.item.quantity, 0),
    };
  }).filter((row) => row.quantity !== 0);
  const cashierReport = [...new Set(financial.map((order) => order.cashierId))].map((cashierId) => {
    const cashierOrders = financial.filter((order) => order.cashierId === cashierId);
    const cashier = users.find((user) => user.id === cashierId);
    return {
      cashierId,
      name: cashier?.name ?? cashier?.username ?? "Former user",
      sales: cashierOrders.reduce((sum, order) => sum + order.total, 0),
      orders: cashierOrders.filter((order) => !order.refundOfOrderId).length,
      refunds: cashierOrders.filter((order) => order.refundOfOrderId).length,
      discountAmount: cashierOrders.filter((order) => !order.refundOfOrderId).reduce((sum, order) => sum + order.discount, 0),
    };
  });
  const discountMap = new Map<string, SalesRangeReport["discounts"][number]>();
  for (const order of sales) {
    if (order.orderDiscount) {
      const row = discountMap.get(order.orderDiscount.reasonCode) ?? { reasonCode: order.orderDiscount.reasonCode, amount: 0, count: 0 };
      const lineDiscount = order.items.reduce((sum, item) => sum + (item.lineDiscount ?? 0), 0);
      row.amount += Math.max(0, order.discount - lineDiscount);
      row.count += 1;
      discountMap.set(row.reasonCode, row);
    }
    for (const item of order.items) {
      if (!item.discount) continue;
      const row = discountMap.get(item.discount.reasonCode) ?? { reasonCode: item.discount.reasonCode, amount: 0, count: 0 };
      row.amount += item.lineDiscount ?? 0;
      row.count += 1;
      discountMap.set(row.reasonCode, row);
    }
  }
  return {
    summary,
    rangeOrders,
    report: {
      summary,
      payments: (["cash", "card", "debt"] as const).map((method) => ({ method, amount: financial.flatMap((order) => order.payments).filter((payment) => payment.method === method).reduce((sum, payment) => sum + payment.amount, 0) })),
      products: productsReport,
      categories: categoryReport,
      hours: [...new Map(financial.map((order) => [new Date(order.createdAt).getHours(), null])).keys()].sort().map((hour) => {
        const rows = financial.filter((order) => new Date(order.createdAt).getHours() === hour);
        return { hour: `${String(hour).padStart(2, "0")}:00`, sales: rows.reduce((sum, order) => sum + order.total, 0), orders: rows.filter((order) => !order.refundOfOrderId).length };
      }),
      cashiers: cashierReport,
      discounts: [...discountMap.values()].sort((a, b) => b.amount - a.amount),
    },
  };
}
