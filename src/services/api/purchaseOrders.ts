import type { PurchaseOrder } from "@/types";
import { products, purchaseOrders, stockMovements, supplierBills, suppliers } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";
import type { PurchaseOrderDraftInput, PurchaseReceiptInput, SupplierReturnInput } from "./purchaseOrders.remote";

function draft(data: PurchaseOrderDraftInput, existing?: PurchaseOrder): PurchaseOrder {
  const sid = getCurrentStoreId(); const supplier = suppliers.find((s) => s.id === data.supplierId && s.storeId === sid)!;
  const items = data.items.map((row) => {
    const product = products.find((p) => p.id === row.productId && p.storeId === sid)!;
    return { id: uid("poi"), productId: product.id, productName: product.name, sku: product.sku, unit: product.unit ?? "piece", orderedQuantity: row.quantity, acceptedQuantity: 0, damagedQuantity: 0, rejectedQuantity: 0, returnedQuantity: 0, estimatedUnitCost: row.unitCost };
  });
  return { id: existing?.id ?? uid("po"), storeId: sid, orderNumber: existing?.orderNumber ?? `PO-${String(purchaseOrders.filter((p) => p.storeId === sid).length + 1).padStart(6, "0")}`, supplierId: supplier.id, supplierName: supplier.name, status: "draft", expectedDate: data.expectedDate, note: data.note, estimatedTotal: items.reduce((sum, row) => sum + row.orderedQuantity * row.estimatedUnitCost, 0), createdAt: existing?.createdAt ?? new Date().toISOString(), items, receipts: [], returns: [] };
}

export const purchaseOrdersApi = {
  list: () => ok(purchaseOrders.filter((row) => row.storeId === getCurrentStoreId())),
  create: (data: PurchaseOrderDraftInput) => { const order = draft(data); purchaseOrders.unshift(order); return ok(order); },
  update: (id: string, data: PurchaseOrderDraftInput) => { const index = purchaseOrders.findIndex((row) => row.id === id); purchaseOrders[index] = draft(data, purchaseOrders[index]); return ok(purchaseOrders[index]); },
  send: (id: string) => { const order = purchaseOrders.find((row) => row.id === id)!; order.status = "sent"; order.sentAt = new Date().toISOString(); return ok(order); },
  cancel: (id: string) => { const order = purchaseOrders.find((row) => row.id === id)!; order.status = "cancelled"; return ok(order); },
  receive: (id: string, data: PurchaseReceiptInput) => {
    const order = purchaseOrders.find((row) => row.id === id)!; const receiptId = uid("pr");
    for (const row of data.items) {
      const item = order.items.find((line) => line.id === row.itemId)!; const product = products.find((p) => p.id === item.productId)!;
      item.acceptedQuantity += row.acceptedQuantity; item.damagedQuantity += row.damagedQuantity; item.rejectedQuantity += row.rejectedQuantity;
      if (row.acceptedQuantity) {
        product.stockQty = (product.stockQty ?? 0) + row.acceptedQuantity; product.cost = row.unitCost;
        stockMovements.unshift({ id: uid("sm"), storeId: order.storeId, productId: product.id, productName: product.name, delta: row.acceptedQuantity, reason: "purchase_receipt", note: order.orderNumber, createdAt: new Date().toISOString() });
      }
    }
    order.receipts.push({ id: receiptId, receivedAt: new Date().toISOString(), supplierInvoiceNumber: data.supplierInvoiceNumber, note: data.note, items: data.items });
    order.status = order.items.every((row) => row.acceptedQuantity + row.damagedQuantity + row.rejectedQuantity >= row.orderedQuantity) ? "received" : "partial";
    if (order.status === "received") order.receivedAt = new Date().toISOString();
    if (data.createBill && data.supplierInvoiceNumber) {
      const total = data.items.reduce((sum, row) => sum + row.acceptedQuantity * row.unitCost, 0);
      supplierBills.unshift({ id: uid("sb"), storeId: order.storeId, supplierId: order.supplierId, supplierName: order.supplierName, invoiceNumber: data.supplierInvoiceNumber, totalAmount: total, paidAmount: 0, remainingAmount: total, dueDate: data.billDueDate, createdAt: new Date().toISOString(), status: "unpaid", payments: [], purchaseOrderId: order.id, purchaseReceiptId: receiptId });
    }
    return ok(order);
  },
  createReturn: (id: string, data: SupplierReturnInput) => {
    const order = purchaseOrders.find((row) => row.id === id)!; const returnedAt = new Date().toISOString();
    for (const row of data.items) {
      const item = order.items.find((line) => line.id === row.itemId)!; const product = products.find((p) => p.id === item.productId)!;
      item.returnedQuantity += row.quantity; product.stockQty = (product.stockQty ?? 0) - row.quantity;
      stockMovements.unshift({ id: uid("sm"), storeId: order.storeId, productId: product.id, productName: product.name, delta: -row.quantity, reason: "supplier_return", note: data.reason, createdAt: returnedAt });
    }
    order.returns.push({ id: uid("sr"), status: "completed", reason: data.reason, returnedAt, items: data.items.map((row) => ({ ...row, unitCost: order.items.find((item) => item.id === row.itemId)!.estimatedUnitCost })) }); return ok(order);
  },
};
