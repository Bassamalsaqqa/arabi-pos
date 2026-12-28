import type {
  CountStartDraft, CountObservation, CountObservationLine, CountObservationResult, PageResult, StockCount, StockCountItem, StockCountSummary,
} from "@/types";
import { ApiError, apiRequest } from "@/services/http";
import { postDocument, reserveDocument } from "@/services/documentPost";
import { pendingDocument } from "@/services/pendingDocument";
import { documentOwner } from "@/services/preferences";
import { countSession, observationLines } from "@/services/countObservations";
import { fitsUnit } from "@/utils/numbers";

function confirmed(item: StockCountItem, { itemId, input }: CountObservationLine) {
  // A replay may already have been superseded. Keep the server's current snapshot.
  return item?.id === itemId && typeof item.productId === "string" && !!item.productId &&
    typeof item.productName === "string" && ["piece", "box", "kg", "liter"].includes(item.unit) &&
    [item.sku, item.barcode, item.productNameAr].every(value => value == null || typeof value === "string") &&
    typeof item.available === "boolean" && typeof item.countedAt === "string" && Number.isFinite(Date.parse(item.countedAt)) &&
    [item.currentQuantity, item.expectedQuantity, item.atCount, item.variance].every(Number.isFinite) &&
    (item.approvedQuantity == null || Number.isFinite(item.approvedQuantity)) &&
    item.countedQuantity != null && fitsUnit(item.countedQuantity, item.unit) && item.countedQuantity >= 0 &&
    item.atCount != null && item.variance != null &&
    Math.round(item.countedQuantity * 1000) - Math.round(item.atCount * 1000) === Math.round(item.variance * 1000) &&
    Number.isSafeInteger(item.stockVersion) && item.countedVersion != null && Number.isSafeInteger(item.countedVersion) &&
    item.stockVersion >= item.countedVersion && item.countedVersion >= input.stockVersion &&
    Number.isSafeInteger(item.revision) && item.revision > input.revision &&
    (item.revision > input.revision + 1 ||
      (item.countedVersion === input.stockVersion && item.countedQuantity === input.countedQuantity));
}

function validPrefix(result: CountObservationResult, lines: CountObservationLine[]) {
  if (!Array.isArray(result?.items) || result.items.length > lines.length ||
    !result.items.every((item, i) => confirmed(item, lines[i]))) return false;
  const { items, stopped } = result;
  if (stopped === null) return items.length === lines.length;
  return items.length < lines.length && stopped?.itemId === lines[items.length].itemId &&
    (stopped.status === 409 || stopped.status === 422) && !!stopped.fields &&
    typeof stopped.fields === "object" && !Array.isArray(stopped.fields) &&
    Object.values(stopped.fields).every(errors => Array.isArray(errors) && errors.every(error => typeof error === "string"));
}

// Checkpoint the exact reservation before dispatch, including on a reload mid-request.
type BeforeSend = (keys: string[]) => void;

async function patchItems(id: string, entries: CountObservationLine[], single: boolean, beforeSend?: BeforeSend): Promise<CountObservationResult> {
  const current = countSession();
  const lines = observationLines(entries);
  const path = `stock-counts/${id}/items`;
  const linePath = (itemId: string) => `${path}/${itemId}?line=1`;
  const attempts = await Promise.all(lines.map(({ itemId, input }) => reserveDocument(linePath(itemId), input, "PATCH")));
  if (!current()) throw new Error("Session changed");
  if (new Set(attempts.map(a => a.key)).size !== lines.length || attempts.some(a => !a.key.trim() || a.key.length > 100)) {
    throw new Error("Invalid count keys");
  }

  beforeSend?.(attempts.map(a => a.key));
  const options = { method: "PATCH", auth: "merchant", keepEnvelope: true } as const;
  const result = single
    ? { stopped: null, items: [(await apiRequest<{ data: StockCountItem }>(linePath(lines[0].itemId), {
      ...options, headers: { "Idempotency-Key": attempts[0].key }, body: lines[0].input,
    }))?.data] }
    : (await apiRequest<{ data: CountObservationResult }>(path, {
      ...options, body: { lines: lines.map((line, i) => ({ ...line, key: attempts[i].key })) },
    }))?.data;
  if (!current()) throw new Error("Session changed");
  if (!validPrefix(result, lines)) throw new ApiError(0, "INVALID_OBSERVATIONS", "Unconfirmed count observations");
  result.items.forEach((_, i) => attempts[i].finish());
  return result;
}

const creation = pendingDocument<CountStartDraft, StockCount>({
  path: () => "stock-counts",
  requireExactRetry: true,
  valid: body => !!documentOwner() && Object.keys(body).every(k => ["name", "type", "notes", "productIds", "automaticTitle"].includes(k))
    && typeof body.name === "string" && !!body.name.trim() && body.name.length <= 160
    && (body.notes === undefined || (typeof body.notes === "string" && body.notes.length <= 1000))
    && (body.automaticTitle === undefined || typeof body.automaticTitle === "boolean")
    && (body.type === "full" ? body.productIds === undefined : body.type === "cycle" && Array.isArray(body.productIds)
      && body.productIds.length > 0 && body.productIds.every(id => typeof id === "string" && !!id.trim())
      && new Set(body.productIds).size === body.productIds.length),
  requestBody: ({ automaticTitle, ...input }) => input,
  confirmed: (count, body, store) => {
    if (!count.id || count.storeId !== store || count.name !== body.name || count.type !== body.type
      || (count.notes ?? undefined) !== body.notes || !Array.isArray(count.items)
      || !count.items.length || count.totalLines !== count.items.length) return false;
    if (!body.productIds) return true;
    const ids = new Set(count.items.map(item => item.productId));
    return count.items.length === body.productIds.length && body.productIds.every(id => ids.has(id));
  },
  rejected: error => !!(error.fields?.overlap || error.fields?.productIds),
});

export const remoteStockCountsApi = {
  page: (cursor?: string) => apiRequest<PageResult<StockCountSummary>>("stock-counts?summary=1" +
    (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { auth: "merchant" }),
  get: (id: string) => apiRequest<StockCount>("stock-counts/" + id, { auth: "merchant" }),
  pendingCreate: () => creation.read(documentOwner()?.storeId ?? ""),
  create: (input: CountStartDraft, retryKey?: string) =>
    creation.post(documentOwner()?.storeId ?? "", input, retryKey, countSession()),
  updateItem: async (id: string, itemId: string, input: CountObservation, beforeSend?: BeforeSend) =>
    (await patchItems(id, [{ itemId, input }], true, beforeSend)).items[0],
  updateItems: (id: string, lines: CountObservationLine[], beforeSend?: BeforeSend) => patchItems(id, lines, false, beforeSend),
  transition: (id: string, action: "submit" | "reopen" | "cancel" | "approve", reviewVersion: number) =>
    apiRequest<StockCount>(`stock-counts/${id}/${action}`, { auth: "merchant", method: "POST", body: { reviewVersion } }),
};
