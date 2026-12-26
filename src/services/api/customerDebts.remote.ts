import { postDocument, postSaved } from "@/services/documentPost";
import type { Customer, CustomerAccount, CustomerDebt, CustomerInput, CustomerPaymentInput, CustomerBalances, PageResult, StatementRows, StatementSection, CustomerOpeningInput, CollectionReturn, CollectionReturnDecision, CollectionCorrectionInput, CollectionReversalInput } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteCustomerDebtsApi = {
  pickerPage: (search: string, cursor?: string, signal?: AbortSignal) => {
    const query = new URLSearchParams({ picker: "1", page: "1", search });
    if (cursor) query.set("cursor", cursor);
    return apiRequest<PageResult<Pick<Customer, "id" | "name" | "phone">>>("customers?" + query, { auth: "merchant", signal });
  },
  page: ({ search, includeArchived, cursor }: { search: string; includeArchived: boolean; cursor?: string }) => {
    const query = new URLSearchParams({ page: "1", search, includeArchived: includeArchived ? "1" : "0" });
    if (cursor) query.set("cursor", cursor);
    return apiRequest<PageResult<Customer>>("customers?" + query, { auth: "merchant" });
  },
  listCustomers: (options?: { search?: string; includeArchived?: boolean; picker?: boolean; id?: string }) => {
    const query = new URLSearchParams();
    if (options?.id) query.set("id", options.id);
    if (options?.picker) query.set("picker", "1");
    if (options?.search) query.set("search", options.search);
    if (options?.includeArchived) query.set("includeArchived", "1");
    return apiRequest<Customer[]>(`customers${query.size ? `?${query}` : ""}`, { auth: "merchant" });
  },
  createCustomer: (data: CustomerInput) => apiRequest<Customer>("customers", {
    method: "POST", body: data, auth: "merchant",
  }),
  account: (customerId: string) => apiRequest<CustomerAccount>(`customers/${customerId}`, { auth: "merchant" }),
  statementPage: <K extends StatementSection>(customerId: string, section: K, cursor: string) =>
    apiRequest<PageResult<StatementRows[K]>>(`customers/${customerId}/statement/${section}?` + new URLSearchParams({ cursor }),
      { auth: "merchant", cache: "no-store" }),
  updateCustomer: (customerId: string, data: CustomerInput) => apiRequest<Customer>(`customers/${customerId}`, {
    method: "PATCH", body: data, auth: "merchant",
  }),
  archiveCustomer: (customerId: string) => apiRequest<Customer>(`customers/${customerId}/archive`, { method: "POST", auth: "merchant" }),
  restoreCustomer: (customerId: string) => apiRequest<Customer>(`customers/${customerId}/restore`, { method: "POST", auth: "merchant" }),
  history: (customerId: string) => apiRequest<CustomerDebt[]>(`customers/${customerId}/debts`, { auth: "merchant" }),
  reprint: (id: string, movement: string) => apiRequest<{ ok: boolean }>("customers/" + id + "/payments/" + movement + "/reprints", {
    method: "POST", auth: "merchant",
  }),
  balances: () => apiRequest<CustomerBalances>("customers/balances", { auth: "merchant" }),
  recordPayment: (id: string, input: CustomerPaymentInput, key?: string) => postSaved<CustomerDebt>(`customers/${id}/payments`, input, key),
  opening: (id: string, input: CustomerOpeningInput) => postDocument<CustomerDebt>(`customers/${id}/opening-balance`, input),
  reserveReturn: (id: string, movement: string, input: { reason: string; expectedRegisterId: string | null }, key: string) =>
    postSaved<CollectionReturn>(`customers/${id}/payments/${movement}/reserve-return`, input, key),
  pendingReturns: () => apiRequest<CollectionReturn[]>("cash-sessions/collection-returns", { auth: "merchant", cache: "no-store" }),
  resolveReturn: (claimId: string, input: CollectionReturnDecision) =>
    postDocument<{ resolutionId: string }>(`cash-sessions/collection-returns/${claimId}/resolve`, input),
  correct: (id: string, movement: string, input: CollectionCorrectionInput, key: string) =>
    postSaved<CustomerDebt>(`customers/${id}/payments/${movement}/reverse`, input, key),
  reverse: (id: string, movement: string, input: CollectionReversalInput, key?: string) =>
    postSaved<CustomerDebt>(`customers/${id}/payments/${movement}/reverse`, input, key),
  totalOutstanding: () => apiRequest<number>("customers/total-outstanding", { auth: "merchant" }),
};
