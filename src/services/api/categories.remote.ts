import { postDocument } from "@/services/documentPost";
import type { Category } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteCategoriesApi = {
  list: () => apiRequest<Category[]>("categories", { auth: "merchant" }),
  listColors: () => apiRequest<string[]>("categories/colors", { auth: "merchant" }),
  create: (data: Omit<Category, "id" | "storeId">) => postDocument<Category>("categories", data),
  update: (id: string, patch: Partial<Category>) => apiRequest<Category>(`categories/${id}`, {
    method: "PATCH", body: patch, auth: "merchant",
  }),
  remove: (id: string) => apiRequest<{ ok: true }>(`categories/${id}`, {
    method: "DELETE", auth: "merchant",
  }),
};
