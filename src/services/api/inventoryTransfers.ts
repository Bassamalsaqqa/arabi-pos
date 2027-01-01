import type { InventoryTransfer, InventoryTransferDraftInput, InventoryTransferReceiptInput, InventoryTransferItem, Product, TransferResolutionInput } from "@/types";
import { fitsUnit } from "@/utils/numbers";
import { codeKey as code } from "@/utils/resolveScan";
import { qtyUnits } from "@/utils/purchases";
import { inventoryTransfers, products, stores } from "./mockData";
import { getCurrentStoreId, getCurrentUser, ok, uid } from "./_utils";
import { recordStock, scanStillMatches } from "./stock.mock";

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("transfer/invalid");
}
const dispatchCurrency = new WeakMap<InventoryTransfer, string>();
const now = () => new Date().toISOString();

function branch(id: string) {
  const user = getCurrentUser();
  const ids = user?.storeIds?.length ? user.storeIds : [user?.storeId];
  const store = stores.find(row => row.id === id && row.tenantId === user?.tenantId && ids.includes(id));
  check(store && user && user.role !== "cashier");
  return store;
}

function source(id: string) {
  const product = products.find(p => p.id === id && p.storeId === getCurrentStoreId());
  check(product?.active && product.trackStock);
  return product;
}

function match(storeId: string, row: Pick<Product, "sku" | "barcode" | "unit">) {
  const keys = new Set([code(row.sku), code(row.barcode)].filter(Boolean));
  const matches = products.filter(p => p.storeId === storeId && p.active && (keys.has(code(p.sku)) || keys.has(code(p.barcode))));
  const p = matches[0];
  if (matches.length !== 1 || !p.trackStock || (p.unit ?? "piece") !== (row.unit ?? "piece")) return;
  let found = false;
  for (const key of ["sku", "barcode"] as const) {
    if (p[key] && row[key]) {
      if (code(p[key]) !== code(row[key])) return;
      found = true;
    }
  }
  return found ? p : undefined;
}

function transferCost(product: Product) {
  return { unitCostSnapshot: product.cost ?? null, costRounded: !!product.costBasis };
}

function build(data: InventoryTransferDraftInput, existing?: InventoryTransfer): InventoryTransfer {
  const from = branch(getCurrentStoreId());
  const to = branch(data.destinationStoreId);
  if (from.currency !== to.currency) throw new Error("transfer/currency");
  check(from.id !== to.id && data.items.length && new Set(data.items.map(i => i.productId)).size === data.items.length);
  const items = data.items.map(({ productId, quantity, expectedSaleUnit, scannedCodes }) => {
    const product = source(productId);
    if ((expectedSaleUnit !== undefined && expectedSaleUnit !== (product.unit ?? "piece")) || !scanStillMatches(product, scannedCodes)) {
      throw new Error("transfer/rescan");
    }
    check(quantity > 0 && fitsUnit(quantity, product.unit));
    const destination = match(to.id, product);
    return {
      id: uid("ti"), sourceProductId: product.id, destinationProductId: destination?.id,
      productName: product.name, productNameAr: product.nameAr, sku: product.sku, barcode: product.barcode, unit: product.unit ?? "piece",
      ...transferCost(product), requestedQuantity: quantity, sentQuantity: 0, receivedQuantity: 0, destinationMatched: !!destination,
      inTransitQuantity: 0, receivableQuantity: 0, rejectedQuantity: 0, returnedQuantity: 0, damagedQuantity: 0, missingQuantity: 0,
    };
  });
  return {
    id: existing?.id ?? uid("tr"), revision: (existing?.revision ?? 0) + 1,
    transferNumber: existing?.transferNumber ?? "TR-" + String(inventoryTransfers.filter(t => t.sourceStoreId === from.id).length + 1).padStart(6, "0"),
    sourceStoreId: from.id, sourceStoreName: from.name, sourceStoreNameAr: from.nameAr, destinationStoreId: to.id,
    destinationStoreName: to.name, destinationStoreNameAr: to.nameAr, direction: "outbound", status: "draft",
    note: data.note, createdAt: existing?.createdAt ?? now(), items, receipts: [], resolutions: [],
  };
}

function current(transfer: InventoryTransfer): InventoryTransfer {
  return { ...structuredClone(transfer), direction: transfer.sourceStoreId === getCurrentStoreId() ? "outbound" : "inbound" };
}

function visible() {
  const store = branch(getCurrentStoreId());
  return inventoryTransfers.filter(row => row.sourceStoreId === store.id || (row.sentAt && row.destinationStoreId === store.id));
}

function get(id: string, revision?: number) {
  const transfer = visible().find(row => row.id === id);
  check(transfer && (revision === undefined || transfer.revision === revision));
  return transfer;
}

function recalculate(item: InventoryTransferItem) {
  item.inTransitQuantity = (qtyUnits(item.sentQuantity) - qtyUnits(item.receivedQuantity) - qtyUnits(item.returnedQuantity)
    - qtyUnits(item.damagedQuantity) - qtyUnits(item.missingQuantity)) / 1000;
  item.receivableQuantity = (qtyUnits(item.inTransitQuantity) - qtyUnits(item.rejectedQuantity)) / 1000;
}

function posted(saved: InventoryTransfer, next: InventoryTransfer) {
  next.revision++;
  next.status = next.items.some(i => i.inTransitQuantity) ? "partially_received" : next.resolutions.length ? "resolved" : "received";
  if (next.status !== "partially_received") next.receivedAt = now();
  return ok(current(Object.assign(saved, next)));
}

function send(id: string, revision: number) {
  const saved = get(id);
  check(saved.sourceStoreId === getCurrentStoreId());
  if (saved.status === "sent") return ok(current(saved));
  check(saved.status === "draft" && saved.revision === revision);
  const next = structuredClone(saved);
  const destination = branch(next.destinationStoreId);
  if (branch(saved.sourceStoreId).currency !== destination.currency) throw new Error("transfer/currency");
  const seen = new Set<string>();
  const changes = next.items.map(row => {
    const product = source(row.sourceProductId);
    const target = match(destination.id, row);
    check(scanStillMatches(product, [row.sku, row.barcode].filter((value): value is string => !!value)));
    check(target && !seen.has(target.id) && (!row.destinationProductId || row.destinationProductId === target.id) &&
      product.barcode === row.barcode && product.sku === row.sku && (product.unit ?? "piece") === row.unit);
    seen.add(target.id);
    row.destinationProductId = target.id;
    row.destinationMatched = true;
    Object.assign(row, transferCost(product));
    row.sentQuantity = row.requestedQuantity;
    recalculate(row);
    return { product, delta: -row.sentQuantity, reason: "transfer_out" as const, transferItem: row, note: next.transferNumber };
  });
  recordStock(changes, "inventory_transfer", id);
  dispatchCurrency.set(saved, destination.currency);
  next.status = "sent";
  next.sentAt = now();
  next.revision++;
  return ok(current(Object.assign(saved, next)));
}

function receive(id: string, data: InventoryTransferReceiptInput) {
  const saved = get(id, data.expectedRevision);
  check(saved.destinationStoreId === getCurrentStoreId() && ["sent", "partially_received"].includes(saved.status));
  const destination = branch(saved.destinationStoreId);
  const from = stores.find(store => store.id === saved.sourceStoreId && store.tenantId === destination.tenantId);
  if (!from || from.currency !== destination.currency || (dispatchCurrency.get(saved) ?? from.currency) !== destination.currency) {
    throw new Error("transfer/currency");
  }
  const next = structuredClone(saved);
  check(data.items.length && new Set(data.items.map(i => i.itemId)).size === data.items.length);
  const receiptId = uid("tir");
  const lines = data.items.map(input => {
    const item = next.items.find(i => i.id === input.itemId);
    check(item && input.quantity > 0 && input.quantity <= item.receivableQuantity && fitsUnit(input.quantity, item.unit));
    const product = match(next.destinationStoreId, item);
    check(product && product.id === item.destinationProductId);
    item.receivedQuantity = (qtyUnits(item.receivedQuantity) + qtyUnits(input.quantity)) / 1000;
    recalculate(item);
    return { product, input, transferItem: item };
  });
  recordStock(lines.map(({ product, input, transferItem }) => ({
    product, delta: input.quantity, reason: "transfer_in", note: next.transferNumber, transferItem,
  })), "inventory_transfer_receipt", receiptId);
  next.receipts.push({ id: receiptId, receivedAt: now(), note: data.note,
    items: lines.map(({ input, product }) => ({ ...input, destinationProductId: product.id })) });
  return posted(saved, next);
}

function resolve(id: string, { expectedRevision, ...data }: TransferResolutionInput) {
  const saved = get(id, expectedRevision);
  const next = current(saved);
  const { itemId, action, quantity, fromRejected, reason } = data;
  check(["sent", "partially_received"].includes(next.status) && reason.trim());
  check(next.direction === "outbound" ? action !== "rejected" : !fromRejected && ["rejected", "damaged"].includes(action));
  const item = next.items.find(i => i.id === itemId);
  check(item && fitsUnit(quantity, item.unit) && quantity > 0 && quantity <= (fromRejected ? item.rejectedQuantity : item.receivableQuantity));
  const event = { ...data, id: uid("trr"), storeId: getCurrentStoreId(), createdAt: now() };
  if (action === "returned") {
    const product = source(item.sourceProductId);
    check((product.unit ?? "piece") === item.unit);
    recordStock([{ product, delta: quantity, reason: "transfer_return", note: reason, transferItem: item }],
      "inventory_transfer_resolution", event.id);
  }
  if (fromRejected) item.rejectedQuantity = (qtyUnits(item.rejectedQuantity) - qtyUnits(quantity)) / 1000;
  const key = `${action}Quantity` as const;
  item[key] = (qtyUnits(item[key]) + qtyUnits(quantity)) / 1000;
  recalculate(item);
  next.resolutions.push(event);
  return posted(saved, next);
}

export const inventoryTransfersApi = {
  page: (cursor?: string) => {
    const all = visible();
    const start = cursor ? all.findIndex(row => row.id === cursor) + 1 : 0;
    const rows = all.slice(start, start + 25).map(current);
    return ok({ rows, nextCursor: all.length > start + 25 ? rows[24].id : null });
  },
  get: (id: string) => ok(current(get(id))),
  create: (data: InventoryTransferDraftInput) => {
    const transfer = build(data);
    inventoryTransfers.unshift(transfer);
    return ok(current(transfer));
  },
  update: (id: string, data: InventoryTransferDraftInput) => {
    const saved = get(id, data.expectedRevision);
    check(saved.sourceStoreId === getCurrentStoreId() && saved.status === "draft");
    return ok(current(Object.assign(saved, build(data, saved))));
  },
  cancel: (id: string, revision: number, _reason: string) => {
    const saved = get(id);
    check(saved.sourceStoreId === getCurrentStoreId());
    if (saved.status === "cancelled") return ok(current(saved));
    check(saved.status === "draft" && saved.revision === revision);
    saved.status = "cancelled";
    saved.cancelledAt = now();
    saved.revision++;
    return ok(current(saved));
  },
  send, receive, resolve,
};
