import type { MemberChange, NewMember, PaymentMethod, RoleCapabilities, Store, StoreLocale, StoreOnlineMenu, StoreSettings, StoreSettingsDocument, User } from "@/types";
import { apiRequest } from "@/services/http";

const currencies = ["ILS", "USD", "JOD"];
const locales: StoreLocale[] = ["ar", "en"];
const paymentMethods: PaymentMethod[] = ["cash", "card", "debt", "store_credit"];

export const remoteStoreApi = {
  getCurrentStore: () => apiRequest<Store>("store", { auth: "merchant" }),
  getStoreSettings: () => apiRequest<StoreSettingsDocument>("store/settings?editor=1", { auth: "merchant", cache: "no-store" }),
  updateStore: (patch: Partial<Store>) => apiRequest<Store>("store", {
    method: "PATCH", body: patch, auth: "merchant",
  }),
  updateStoreSettings: (settings: StoreSettings, revision: string) => apiRequest<StoreSettingsDocument>("store/settings?editor=1", {
    method: "PATCH", body: { settings, revision }, auth: "merchant",
  }),
  getOnlineMenu: () => apiRequest<StoreOnlineMenu>("store/online-menu", { auth: "merchant" }),
  updateOnlineMenu: (menu: Omit<StoreOnlineMenu, "available" | "publicUrl" | "publishedAt">) => apiRequest<StoreOnlineMenu>("store/online-menu", {
    method: "PATCH", body: menu, auth: "merchant",
  }),
  listCurrencies: async () => [...currencies],
  listLocales: async () => [...locales],
  listPaymentMethods: async () => [...paymentMethods],
  listBusinessTypePresets: async () => [],
  listCategoryPresets: async () => [],
  listUsers: () => apiRequest<User[]>("users", { auth: "merchant" }),
  getRoleCapabilities: () => apiRequest<RoleCapabilities>("role-capabilities", { auth: "merchant" }),
  createUser: (body: NewMember, key: string) =>
    apiRequest<User>("users", { method: "POST", body, auth: "merchant", headers: { "Idempotency-Key": key } }),
  updateUser: (id: string, body: MemberChange, key: string) =>
    apiRequest<User>("users/" + id, { method: "PATCH", body, auth: "merchant", headers: { "Idempotency-Key": key } }),
};
