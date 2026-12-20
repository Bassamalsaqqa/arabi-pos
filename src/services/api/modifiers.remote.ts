import { postDocument } from "@/services/documentPost";
import type { ModifierGroup, ModifierGroupInput, ModifierOption } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteModifiersApi = {
  list: () => apiRequest<ModifierGroup[]>("modifier-groups", { auth: "merchant" }),
  byIds: (ids: string[]) => apiRequest<ModifierGroup[]>(`modifier-groups?ids=${encodeURIComponent(ids.join(","))}`, { auth: "merchant" }),
  createGroup: (data: ModifierGroupInput) => postDocument<ModifierGroup>("modifier-groups", data),
  updateGroup: (id: string, patch: Partial<ModifierGroupInput>) =>
    postDocument<ModifierGroup>("modifier-groups/" + id, patch, undefined, "PATCH"),
  removeGroup: (id: string) => apiRequest<{ ok: true }>(`modifier-groups/${id}`, {
    method: "DELETE", auth: "merchant",
  }),
  addOption: (groupId: string, option: Omit<ModifierOption, "id" | "groupId">) =>
    postDocument<ModifierOption>("modifier-groups/" + groupId + "/options", option),
  removeOption: (groupId: string, optionId: string) => apiRequest<{ ok: true }>(
    `modifier-groups/${groupId}/options/${optionId}`, { method: "DELETE", auth: "merchant" },
  ),
};
