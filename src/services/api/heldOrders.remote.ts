import type { HeldOrder } from "@/types";
import { apiRequest } from "@/services/http";
import type { CreateHeldOrderInput } from "./heldOrders";

export const remoteHeldOrdersApi = {
  list: () => apiRequest<HeldOrder[]>("held-orders", { auth: "merchant" }),
  create: (body: CreateHeldOrderInput) => apiRequest<HeldOrder>("held-orders", {
    method: "POST", body, auth: "merchant",
  }),
  consume: (id: string) => apiRequest<HeldOrder>(`held-orders/${id}/consume`, {
    method: "POST", auth: "merchant",
  }),
  cancel: (id: string) => apiRequest<HeldOrder>(`held-orders/${id}/cancel`, {
    method: "POST", auth: "merchant",
  }),
};
