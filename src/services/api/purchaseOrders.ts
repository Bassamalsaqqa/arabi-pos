import type { PurchaseBillInput, PurchaseOrder, PurchaseOrderDraftInput, PurchaseOrderStatus, PurchaseReceiptInput, PurchaseReceiptItem, SupplierBill, SupplierReturnInput } from "@/types";
import { ApiError } from "@/services/http";
import { receiptCost } from "./costs.mock";
import { fitsUnit, readMoney } from "@/utils/numbers";
import { changedEstimates, draftNeedsQuote, lineAmount, minor, outstanding, qtyUnits, receiptAmounts, returnCents } from "@/utils/purchases";
import { products, purchaseOrders, supplierBills, suppliers } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";
import { creditReturn } from "./supplierBills";
import { recordStock, scanStillMatches } from "./stock.mock";

const scoped = () => purchaseOrders.filter(order => order.storeId === getCurrentStoreId());
const now = () => new Date().toISOString();
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("purchase/invalid");
}

function get(id: string, revision?: number, statuses?: PurchaseOrderStatus[]) {
  const order = scoped().find(row => row.id === id);
  check(order && (revision === undefined || order.revision === revision) && (!statuses || statuses.includes(order.status)));
  return order;
}

function show(order: PurchaseOrder) {
  const copy = structuredClone(order);
  for (const receipt of copy.receipts) {
    const bill = supplierBills.find(b => b.purchaseReceiptId === receipt.id && b.storeId === order.storeId);
    if (bill) receipt.supplierInvoiceNumber ??= bill.invoiceNumber;
    if (bill) receipt.bill = { id: bill.id, paidAmount: bill.paidAmount, creditedAmount: bill.creditedAmount ?? 0,
      remainingAmount: bill.remainingAmount, totalAmount: bill.totalAmount };
  }
  return ok(copy);
}

function productFor(id: string, unit?: string) {
  const product = products.find(p => p.id === id && p.storeId === getCurrentStoreId() && p.trackStock && p.active);
  check(product && (!unit || (product.unit ?? "piece") === unit));
  return product;
}

function requireQuote() {
  const message = "Enter the supplier unit cost before discount.";
  throw new ApiError(422, "validation_failed", message, { supplierCost: [message] });
}

function draft(data: PurchaseOrderDraftInput, existing?: PurchaseOrder): PurchaseOrder {
  const storeId = getCurrentStoreId();
  const supplier = suppliers.find(s => s.id === data.supplierId && s.storeId === storeId);
  check(supplier && data.items.length && new Set(data.items.map(row => row.productId)).size === data.items.length);
  const items = data.items.map(row => {
    const product = productFor(row.productId);
    check((!row.expectedSaleUnit || (product.unit ?? "piece") === row.expectedSaleUnit) && scanStillMatches(product, row.scannedCodes));
    if (draftNeedsQuote(product, row.unitCost) && row.supplierCostEntered !== true) requireQuote();
    check(row.quantity > 0 && fitsUnit(row.quantity, product.unit) && readMoney(String(row.unitCost)) != null);
    return { id: uid("poi"), productId: product.id, productName: product.name, productNameAr: product.nameAr, sku: product.sku, barcode: product.barcode,
      unit: product.unit ?? "piece", orderedQuantity: row.quantity, acceptedQuantity: 0, damagedQuantity: 0,
      rejectedQuantity: 0, returnedQuantity: 0, estimatedUnitCost: row.unitCost };
  });
  const total = items.reduce((n, item) => n + lineAmount(item.orderedQuantity, item.estimatedUnitCost), 0);
  check(total < 1e12);
  return { id: existing?.id ?? uid("po"), storeId, orderNumber: existing?.orderNumber ?? "PO-" + String(scoped().length + 1).padStart(6, "0"),
    supplierId: supplier.id, supplierName: supplier.name, status: "draft", revision: (existing?.revision ?? 0) + 1, expectedDate: data.expectedDate,
    note: data.note, estimatedTotal: total / 100, createdAt: existing?.createdAt ?? now(), items, receipts: [], returns: [] };
}

function transition(id: string, revision: number, status: PurchaseOrderStatus, from: PurchaseOrderStatus[], reason?: string, reviewedItemIds?: string[]) {
  const order = get(id);
  if (order.status === status && order.closeReason === reason) return show(order);
  check(order.revision === revision && from.includes(order.status) && (status !== "closed" || reason?.trim()));
  if (status === "sent") {
    for (const item of order.items) {
      if (draftNeedsQuote(productFor(item.productId), item.estimatedUnitCost) && !reviewedItemIds?.includes(item.id)) requireQuote();
    }
    order.sentAt = now();
  }
  order.closeReason = reason;
  order.status = status;
  order.revision++;
  return show(order);
}

function receive(id: string, data: PurchaseReceiptInput) {
  const current = get(id, data.expectedRevision, data.directDelivery ? ["draft"] : ["sent", "partial"]);
  if (data.directDelivery) check(data.expectedRevision === current.revision && data.items.length === current.items.length);
  const order = structuredClone(current);
  const receiptId = uid("pr");
  const discountAmount = data.discountAmount ?? 0;
  check(data.items.length && new Set(data.items.map(row => row.itemId)).size === data.items.length && readMoney(String(discountAmount)) != null);
  const changed = changedEstimates(order);
  const staged = data.items.map(row => {
    const item = order.items.find(line => line.id === row.itemId);
    check(item && readMoney(String(row.unitCost)) != null);
    const parts = [row.acceptedQuantity, row.damagedQuantity, row.rejectedQuantity, row.backorderedQuantity];
    const units = parts.reduce((n, x) => n + qtyUnits(x), 0);
    check(parts.every(q => q >= 0 && fitsUnit(q, item.unit)) && units > 0 && units <= qtyUnits(outstanding(item)));
    if (data.directDelivery) check(!row.backorderedQuantity && units === qtyUnits(outstanding(item)));
    item.acceptedQuantity = (qtyUnits(item.acceptedQuantity) + qtyUnits(row.acceptedQuantity)) / 1000;
    item.damagedQuantity = (qtyUnits(item.damagedQuantity) + qtyUnits(row.damagedQuantity)) / 1000;
    item.rejectedQuantity = (qtyUnits(item.rejectedQuantity) + qtyUnits(row.rejectedQuantity)) / 1000;
    const product = productFor(item.productId, item.unit);
    check(scanStillMatches(product, row.scannedCodes));
    if (data.directDelivery) check(product.barcode === item.barcode && product.sku === item.sku);
    const unsafeEstimate = row.unitCost === item.estimatedUnitCost && (product.costBasis || changed.has(item.id));
    if (row.acceptedQuantity && (row.unitCost === 0 || unsafeEstimate) && row.supplierCostEntered !== true) requireQuote();
    return product;
  });
  const amounts = receiptAmounts(data.items.map(({ supplierCostEntered: _, ...row }) => row), discountAmount);
  check(amounts && (data.billTotal == null || data.billTotal === amounts.total));
  let bill: SupplierBill | undefined;
  if (data.createBill) {
    check(amounts.total > 0 && data.supplierInvoiceNumber?.trim() && !supplierBills.some(b => b.storeId === order.storeId &&
      b.supplierId === order.supplierId && b.invoiceNumber === data.supplierInvoiceNumber));
    bill = { id: uid("sb"), storeId: order.storeId, supplierId: order.supplierId, supplierName: order.supplierName,
      invoiceNumber: data.supplierInvoiceNumber, totalAmount: amounts.total, paidAmount: 0, remainingAmount: amounts.total,
      dueDate: data.billDueDate, createdAt: now(), status: "unpaid", payments: [], purchaseOrderId: order.id, purchaseReceiptId: receiptId };
  }
  const items: PurchaseReceiptItem[] = amounts.items.map(row => ({ ...row, id: uid("pri"), returnableQuantity: row.acceptedQuantity }));
  recordStock(items.flatMap((row, index) => row.acceptedQuantity ? [{ product: staged[index], delta: row.acceptedQuantity,
    reason: "purchase_receipt" as const, note: order.orderNumber }] : []), "purchase_receipt", receiptId);
  items.forEach((row, index) => {
    if (row.acceptedQuantity) Object.assign(staged[index], receiptCost(row));
  });
  if (bill) supplierBills.unshift(bill);
  order.receipts.push({ id: receiptId, receivedAt: now(), supplierInvoiceNumber: data.supplierInvoiceNumber, note: data.note,
    items, netAmount: amounts.total, discountAmount });
  order.status = order.items.every(row => !outstanding(row)) ? "received" : "partial";
  if (order.status === "received") order.receivedAt = now();
  order.revision++;
  return show(Object.assign(current, order));
}

function createReturn(id: string, data: SupplierReturnInput) {
  const current = get(id, data.expectedRevision, ["partial", "received", "closed"]);
  const order = structuredClone(current);
  const receipt = order.receipts.find(r => r.items.some(item => item.id === data.items[0]?.receiptItemId));
  check(receipt && data.reason.trim() && data.items.length && new Set(data.items.map(r => r.itemId)).size === data.items.length);
  const returnId = uid("sr");
  const items = data.items.map(row => {
    const item = order.items.find(i => i.id === row.itemId);
    const source = receipt.items.find(i => i.itemId === row.itemId && i.id === row.receiptItemId);
    check(source && item && fitsUnit(row.quantity, item.unit));
    const cents = returnCents(source, row.quantity);
    check(cents != null);
    source.returnableQuantity = (qtyUnits(source.returnableQuantity!) - qtyUnits(row.quantity)) / 1000;
    item.returnedQuantity = (qtyUnits(item.returnedQuantity) + qtyUnits(row.quantity)) / 1000;
    return { ...row, unitCost: source.unitCost, amount: cents / 100, product: productFor(item.productId, item.unit) };
  });
  const total = items.reduce((n, item) => n + minor(item.amount), 0) / 100;
  check(total === data.expectedAmount);
  const bill = supplierBills.find(b => b.storeId === order.storeId && b.purchaseReceiptId === receipt.id);
  check(bill || !receipt.supplierInvoiceNumber || !supplierBills.some(b => b.storeId === order.storeId &&
    b.supplierId === order.supplierId && b.invoiceNumber === receipt.supplierInvoiceNumber));
  if (bill?.remainingAmount !== data.expectedRemainingAmount) throw new Error("bill/balance");
  recordStock(items.map(({ product, quantity }) => ({ product, delta: -quantity, reason: "supplier_return", note: data.reason })),
    "supplier_return", returnId);
  if (bill && total) creditReturn(bill, returnId, total);
  order.returns.push({ id: returnId, status: "completed", returnedAt: now(), reason: data.reason, creditAmount: bill ? total : null,
    items: items.map(({ receiptItemId, itemId, amount, quantity, unitCost }) => ({ receiptItemId, itemId, amount, quantity, unitCost })) });
  order.revision++;
  return show(Object.assign(current, order));
}

export const purchaseOrdersApi = {
  page: (cursor?: string) => {
    const orders = scoped();
    const start = cursor ? orders.findIndex(order => order.id === cursor) + 1 : 0;
    const rows = orders.slice(start, start + 25);
    return ok({ rows, nextCursor: orders.length > start + 25 ? rows[24].id : null });
  },
  get: (id: string) => show(get(id)),
  create: (data: PurchaseOrderDraftInput) => {
    const order = draft(data);
    purchaseOrders.unshift(order);
    return show(order);
  },
  update: (id: string, data: PurchaseOrderDraftInput) => {
    const current = get(id, data.expectedRevision, ["draft"]);
    return show(Object.assign(current, draft(data, current)));
  },
  send: (id: string, revision: number, reviewedItemIds?: string[]) => transition(id, revision, "sent", ["draft"], undefined, reviewedItemIds),
  cancel: (id: string, revision: number, reason?: string) => transition(id, revision, "cancelled", ["draft", "sent"], reason),
  close: (id: string, revision: number, reason: string) => transition(id, revision, "closed", ["partial"], reason),
  bill: (id: string, receiptId: string, data: PurchaseBillInput) => {
    const order = get(id, data.expectedRevision);
    const receipt = order.receipts.find(r => r.id === receiptId);
    check(receipt && data.invoiceNumber.trim() && data.amount > 0 && receipt.netAmount === data.amount &&
      (!receipt.supplierInvoiceNumber || receipt.supplierInvoiceNumber === data.invoiceNumber) &&
      receipt.items.every(i => i.acceptedQuantity === i.returnableQuantity) && !supplierBills.some(b => b.purchaseReceiptId === receiptId));
    const existing = supplierBills.find(b => b.storeId === order.storeId && b.supplierId === order.supplierId && b.invoiceNumber === data.invoiceNumber);
    if (data.billId) {
      check(existing && existing.id === data.billId && existing.totalAmount === data.amount && !existing.purchaseReceiptId);
      existing.purchaseOrderId = id;
      existing.purchaseReceiptId = receiptId;
    } else {
      check(!existing);
      supplierBills.unshift({ id: uid("sb"), storeId: order.storeId, supplierId: order.supplierId, supplierName: order.supplierName,
        invoiceNumber: data.invoiceNumber, totalAmount: data.amount, paidAmount: 0, remainingAmount: data.amount, purchaseOrderId: id,
        purchaseReceiptId: receiptId, dueDate: data.billDueDate, createdAt: now(), status: "unpaid", payments: [] });
    }
    order.revision++;
    return show(order);
  },
  pendingReceipt: () => null,
  pendingReturn: () => null,
  receive, createReturn,
};
