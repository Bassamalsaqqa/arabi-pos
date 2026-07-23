import type { DailySalesSummary } from "@/types";
import { orders, expenses, products } from "./mockData";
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
};
