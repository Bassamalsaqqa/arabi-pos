import type { CostPreview, Product, PurchaseOrder, PurchaseOrderItem, PurchaseReceiptItem, PurchaseReceiptRow } from "@/types";
import { prorate } from "@/features/pos/utils/refundPreview";

export const qtyUnits = (qty: number) => Math.round(qty * 1000);
export const minor = (amount: number) => Math.round(amount * 100);

export function costPreview({ cost, costBasis }: Pick<Product, "cost" | "costBasis">): CostPreview {
  if (costBasis) return { amountCents: minor(costBasis.amount), quantityUnits: qtyUnits(costBasis.quantity) };
  return cost == null ? null : minor(cost);
}

export function draftNeedsQuote(product: Product, estimate?: number) {
  return !!product.costBasis || (estimate === 0 && product.cost !== 0);
}

// An exact receipt can clear the product basis without making the original estimate reliable again.
export function changedEstimates(order: PurchaseOrder) {
  const estimates = new Map(order.items.map(item => [item.id, item.estimatedUnitCost]));
  const changed = new Set<string>();
  for (const receipt of order.receipts) for (const row of receipt.items) {
    if (row.acceptedQuantity > 0 && row.unitCost !== estimates.get(row.itemId)) changed.add(row.itemId);
  }
  return changed;
}

export const outstanding = (line: PurchaseOrderItem) =>
  (qtyUnits(line.orderedQuantity) - qtyUnits(line.acceptedQuantity) - qtyUnits(line.damagedQuantity) - qtyUnits(line.rejectedQuantity)) / 1000;
export const lineAmount = (quantity: number, cost: number) => prorate(minor(cost), qtyUnits(quantity), 1000);

export function receiptAmounts(rows: PurchaseReceiptRow[], discount: number) {
  const amounts = rows.map(row => lineAmount(row.acceptedQuantity, row.unitCost));
  const gross = amounts.reduce((a, b) => a + b, 0);
  const reduction = minor(discount);
  if (gross >= 1e12 || reduction > gross || reduction < 0) return null;
  let running = 0, allocated = 0;
  const items = rows.map((row, i) => {
    running += amounts[i];
    const target = gross ? prorate(reduction, running, gross) : 0;
    const share = target - allocated;
    allocated = target;
    return { ...row, netAmount: (amounts[i] - share) / 100, discountAmount: share / 100 };
  });
  return { items, total: (gross - reduction) / 100, gross: gross / 100 };
}

export function returnCents(source: PurchaseReceiptItem, quantity: number) {
  const available = qtyUnits(source.returnableQuantity ?? 0);
  const count = qtyUnits(quantity);
  if (count <= 0 || count > available) return null;
  const total = qtyUnits(source.acceptedQuantity);
  const net = minor(source.netAmount);
  return prorate(net, total - available + count, total) - prorate(net, total - available, total);
}
