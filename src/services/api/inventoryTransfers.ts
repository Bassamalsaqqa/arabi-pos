import type { InventoryTransfer } from "@/types";
import { inventoryTransfers, products, stockMovements, stores } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";
import type { InventoryTransferDraftInput, InventoryTransferReceiptInput } from "./inventoryTransfers.remote";

function build(data: InventoryTransferDraftInput, existing?: InventoryTransfer): InventoryTransfer {
  const sourceStoreId = getCurrentStoreId();
  const source = stores.find((store) => store.id === sourceStoreId)!;
  const destination = stores.find((store) => store.id === data.destinationStoreId && store.tenantId === source.tenantId)!;
  const items = data.items.map((input) => {
    const product = products.find((row) => row.id === input.productId && row.storeId === sourceStoreId)!;
    const match = products.find((row) =>
      row.storeId === destination.id && row.active &&
      ((product.sku && row.sku?.toLowerCase() === product.sku.toLowerCase()) || (product.barcode && row.barcode === product.barcode)));
    return {
      id: uid("ti"), sourceProductId: product.id, destinationProductId: match?.id,
      productName: product.name, sku: product.sku, barcode: product.barcode, unit: product.unit ?? "piece",
      unitCostSnapshot: product.cost ?? 0, requestedQuantity: input.quantity, sentQuantity: 0,
      receivedQuantity: 0, destinationMatched: !!match,
    };
  });
  return {
    id: existing?.id ?? uid("tr"),
    transferNumber: existing?.transferNumber ?? `TR-${String(inventoryTransfers.filter((row) => row.sourceStoreId === sourceStoreId).length + 1).padStart(6, "0")}`,
    sourceStoreId, sourceStoreName: source.name, destinationStoreId: destination.id,
    destinationStoreName: destination.name, direction: "outbound", status: "draft",
    note: data.note, createdAt: existing?.createdAt ?? new Date().toISOString(), items, receipts: [],
  };
}

function current(transfer: InventoryTransfer): InventoryTransfer {
  return { ...transfer, direction: transfer.sourceStoreId === getCurrentStoreId() ? "outbound" : "inbound" };
}

export const inventoryTransfersApi = {
  list: () => ok(inventoryTransfers.filter((row) => [row.sourceStoreId, row.destinationStoreId].includes(getCurrentStoreId())).map(current)),
  create: (data: InventoryTransferDraftInput) => {
    const transfer = build(data); inventoryTransfers.unshift(transfer); return ok(current(transfer));
  },
  update: (id: string, data: InventoryTransferDraftInput) => {
    const index = inventoryTransfers.findIndex((row) => row.id === id && row.sourceStoreId === getCurrentStoreId());
    inventoryTransfers[index] = build(data, inventoryTransfers[index]); return ok(current(inventoryTransfers[index]));
  },
  send: (id: string) => {
    const transfer = inventoryTransfers.find((row) => row.id === id && row.sourceStoreId === getCurrentStoreId())!;
    if (transfer.items.some((row) => !row.destinationProductId)) throw new Error("transfer/destination-product-missing");
    for (const item of transfer.items) {
      const product = products.find((row) => row.id === item.sourceProductId)!;
      if ((product.stockQty ?? 0) < item.requestedQuantity) throw new Error("transfer/insufficient-stock");
      product.stockQty = (product.stockQty ?? 0) - item.requestedQuantity;
      item.sentQuantity = item.requestedQuantity;
      stockMovements.unshift({ id: uid("sm"), storeId: transfer.sourceStoreId, productId: product.id, productName: product.name, delta: -item.sentQuantity, reason: "transfer_out", note: transfer.transferNumber, createdAt: new Date().toISOString() });
    }
    transfer.status = "sent"; transfer.sentAt = new Date().toISOString(); return ok(current(transfer));
  },
  cancel: (id: string) => {
    const transfer = inventoryTransfers.find((row) => row.id === id && row.sourceStoreId === getCurrentStoreId())!;
    transfer.status = "cancelled"; transfer.cancelledAt = new Date().toISOString(); return ok(current(transfer));
  },
  receive: (id: string, data: InventoryTransferReceiptInput) => {
    const transfer = inventoryTransfers.find((row) => row.id === id && row.destinationStoreId === getCurrentStoreId())!;
    const receivedAt = new Date().toISOString();
    for (const input of data.items) {
      const item = transfer.items.find((row) => row.id === input.itemId)!;
      if (input.quantity > item.sentQuantity - item.receivedQuantity) throw new Error("transfer/quantity-exceeded");
      const product = products.find((row) => row.id === item.destinationProductId)!;
      item.receivedQuantity += input.quantity; product.stockQty = (product.stockQty ?? 0) + input.quantity; product.cost = item.unitCostSnapshot;
      stockMovements.unshift({ id: uid("sm"), storeId: transfer.destinationStoreId, productId: product.id, productName: product.name, delta: input.quantity, reason: "transfer_in", note: transfer.transferNumber, createdAt: receivedAt });
    }
    transfer.receipts.push({ id: uid("tir"), receivedAt, note: data.note, items: data.items.map((row) => ({ ...row, destinationProductId: transfer.items.find((item) => item.id === row.itemId)!.destinationProductId! })) });
    transfer.status = transfer.items.every((row) => row.receivedQuantity >= row.sentQuantity) ? "received" : "partially_received";
    if (transfer.status === "received") transfer.receivedAt = receivedAt;
    return ok(current(transfer));
  },
};
