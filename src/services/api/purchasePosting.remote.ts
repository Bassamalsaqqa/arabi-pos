import { pendingDocument } from "@/services/pendingDocument";
import { documentOwner } from "@/services/preferences";
import type { PurchaseOrder, PurchaseReceiptInput, SupplierReturnInput } from "@/types";
import { readMoney, readQuantity } from "@/utils/numbers";
import { minor, receiptAmounts } from "@/utils/purchases";

// Only a POST acknowledges a specific operation. The detail GET can contain
// several identical deliveries, and its balance may already include other payments.
type Posted = PurchaseOrder & { posting?: { key: string; receiptId?: string; returnId?: string } };
const only = (value: object, fields: string[]) => Object.keys(value).every(key => fields.includes(key));
const text = (value: string, max: number) => typeof value === "string" && !!value.trim() && value.length <= max;
const money = (value: unknown) => typeof value === "number" && readMoney(String(value)) === value;
const quantity = (value: number) => Number.isFinite(value) && readQuantity(String(value)) === value;

function validOrder(body: PurchaseReceiptInput | SupplierReturnInput) {
  return !!documentOwner() && Number.isSafeInteger(body.expectedRevision) && body.expectedRevision > 0
    && Array.isArray(body.items) && body.items.length > 0 && body.items.length <= 200
    && body.items.every(item => !!item && text(item.itemId, 40))
    && new Set(body.items.map(item => item.itemId)).size === body.items.length;
}

function confirmed(order: Posted, id: string, key: string, body: PurchaseReceiptInput | SupplierReturnInput) {
  return order.id === id && order.storeId === documentOwner()?.storeId && order.posting?.key === key
    && Number.isSafeInteger(order.revision) && order.revision > body.expectedRevision
    && Array.isArray(order.items) && Array.isArray(order.receipts) && Array.isArray(order.returns)
    && body.items.every(row => order.items.some(item => item.id === row.itemId));
}

function validTotal(body: PurchaseReceiptInput) {
  const total = receiptAmounts(body.items, body.discountAmount ?? 0)?.total;
  return total !== undefined && (body.billTotal === undefined || body.billTotal === total)
    && (!body.createBill || (!!body.supplierInvoiceNumber && total > 0));
}

const quantities = ["acceptedQuantity", "damagedQuantity", "rejectedQuantity", "backorderedQuantity"] as const;
export const deliveries = pendingDocument<PurchaseReceiptInput, Posted>({
  path: id => "purchase-orders/" + id + "/receipts",
  requireExactRetry: true,
  requireRejectionProof: true,
  valid: body => validOrder(body)
    && (body.directDelivery === undefined || body.directDelivery === true)
    && only(body, ["items", "directDelivery", "createBill", "expectedRevision", "discountAmount", "billTotal", "supplierInvoiceNumber", "billDueDate", "note"])
    && (body.createBill === undefined || typeof body.createBill === "boolean")
    && (body.note === undefined || text(body.note, 2000))
    && (body.supplierInvoiceNumber === undefined || text(body.supplierInvoiceNumber, 120))
    && (body.billDueDate === undefined || (!!body.createBill && typeof body.billDueDate === "string" && /^\d{4}-\d\d-\d\d$/.test(body.billDueDate)))
    && (body.discountAmount === undefined || money(body.discountAmount))
    && body.items.every(row => only(row, ["itemId", "unitCost", "supplierCostEntered", "scannedCodes", ...quantities]) && money(row.unitCost)
      && (row.scannedCodes === undefined || (Array.isArray(row.scannedCodes) && row.scannedCodes.length > 0
        && row.scannedCodes.length <= 2 && row.scannedCodes.every(code => text(code, 80))))
      && (row.supplierCostEntered === undefined || row.supplierCostEntered === true)
      && quantities.every(field => quantity(row[field])) && quantities.some(field => row[field] > 0))
    && validTotal(body),
  confirmed: (order, body, id, key) => {
    if (!confirmed(order, id, key, body) || !order.posting?.receiptId) return false;
    const receipt = order.receipts.find(row => row.id === order.posting?.receiptId);
    return !!receipt && receipt.netAmount === receiptAmounts(body.items, body.discountAmount ?? 0)?.total
      && receipt.discountAmount === (body.discountAmount ?? 0)
      && (receipt.note ?? undefined) === body.note
      && (!body.supplierInvoiceNumber || receipt.supplierInvoiceNumber === body.supplierInvoiceNumber)
      && (!body.createBill || (!!receipt.bill?.id && receipt.bill.totalAmount === receipt.netAmount))
      && receipt.items.length === body.items.length && body.items.every(row => receipt.items.some(item =>
        item.itemId === row.itemId && item.unitCost === row.unitCost && quantities.every(field => item[field] === row[field])));
  },
  rejected: ({ fields, status }) => status === 409 ? !!fields?.expectedRevision
    : !!(fields?.supplierCost || fields?.supplierInvoiceNumber || fields?.billTotal || fields?.items || fields?.productId || fields?.delta),
});

export const returns = pendingDocument<SupplierReturnInput, Posted>({
  path: id => "purchase-orders/" + id + "/returns",
  requireExactRetry: true,
  requireRejectionProof: true,
  valid: body => validOrder(body) && only(body, ["items", "reason", "expectedRevision", "expectedAmount", "expectedRemainingAmount"])
    && text(body.reason, 300) && money(body.expectedAmount)
    && (body.expectedRemainingAmount === undefined || money(body.expectedRemainingAmount))
    && body.items.every(row => only(row, ["itemId", "receiptItemId", "quantity"]) && text(row.receiptItemId, 40)
      && quantity(row.quantity) && row.quantity > 0),
  confirmed: (order, body, id, key) => {
    if (!confirmed(order, id, key, body) || !order.posting?.returnId) return false;
    const saved = order.returns.find(row => row.id === order.posting?.returnId);
    return !!saved && saved.status === "completed" && saved.reason === body.reason
      && order.receipts.some(receipt => body.items.every(row =>
        receipt.items.some(line => line.id === row.receiptItemId && line.itemId === row.itemId)))
      && saved.items.length === body.items.length && body.items.every(row => saved.items.some(item =>
        item.itemId === row.itemId && item.receiptItemId === row.receiptItemId && item.quantity === row.quantity && money(item.amount)))
      && saved.items.reduce((sum, item) => sum + minor(item.amount!), 0) === minor(body.expectedAmount)
      && (body.expectedRemainingAmount === undefined || !body.expectedAmount || saved.creditAmount === body.expectedAmount);
  },
  rejected: ({ fields, status }) => status === 409 ? !!fields?.expectedRevision
    : !!(fields?.expectedRemainingAmount || fields?.expectedAmount || fields?.billId || fields?.reconcile
      || fields?.items || fields?.productId || fields?.delta || fields?.creditId),
});
