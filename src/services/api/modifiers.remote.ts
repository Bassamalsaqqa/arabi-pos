import type { ModifierGroup, ModifierOption } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteModifiersApi = {
  list: () => apiRequest<ModifierGroup[]>("modifier-groups", { auth: "merchant" }),
  byIds: (ids: string[]) => apiRequest<ModifierGroup[]>(`modifier-groups?ids=${encodeURIComponent(ids.join(","))}`, { auth: "merchant" }),
  createGroup: (data: Omit<ModifierGroup, "id" | "storeId" | "options"> & { options?: Omit<ModifierOption, "id" | "groupId">[] }) =>
    apiRequest<ModifierGroup>("modifier-groups", { method: "POST", body: data, auth: "merchant" }),
  updateGroup: (id: string, patch: Partial<ModifierGroup>) => apiRequest<ModifierGroup>(`modifier-groups/${id}`, {
    method: "PATCH", body: patch, auth: "merchant",
  }),
  removeGroup: (id: string) => apiRequest<{ ok: true }>(`modifier-groups/${id}`, {
    method: "DELETE", auth: "merchant",
  }),
  addOption: (groupId: string, option: Omit<ModifierOption, "id" | "groupId">) =>
    apiRequest<ModifierOption>(`modifier-groups/${groupId}/options`, {
      method: "POST", body: option, auth: "merchant",
    }),
  removeOption: (groupId: string, optionId: string) => apiRequest<{ ok: true }>(
    `modifier-groups/${groupId}/options/${optionId}`, { method: "DELETE", auth: "merchant" },
  ),
};
