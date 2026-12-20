import type { ReceiptFilters } from "@/types";

export function receiptLink(filters: ReceiptFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && key !== "search") params.set(key, String(value));
  }
  return "/orders?" + params;
}

export function receiptFilters(params: URLSearchParams): ReceiptFilters {
  const values: ReceiptFilters = {};
  for (const key of ["from","to","id","productId","categoryId","cashierId","customerId","sessionId"] as const) {
    const value = params.get(key);
    if (value && /^[A-Za-z0-9_-]{1,40}$/.test(value)) values[key] = value;
  }
  const kind = params.get("kind");
  if (kind === "posted" || kind === "sale" || kind === "return" || kind === "discount") values.kind = kind;
  const method = params.get("method");
  if (method === "cash" || method === "card" || method === "debt" || method === "store_credit") values.method = method;
  if (params.get("status") === "voided") values.status = "voided";
  return values;
}
