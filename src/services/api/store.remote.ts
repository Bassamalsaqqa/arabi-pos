import type { PaymentMethod, RoleCapabilities, Store, StoreLocale, StoreOnlineMenu, StoreSettings, User } from "@/types";
import { apiRequest } from "@/services/http";

const currencies = ["ILS", "USD", "JOD"];
const locales: StoreLocale[] = ["ar", "en"];
const paymentMethods: PaymentMethod[] = ["cash", "card", "debt", "store_credit"];

type CreateUserInput = Omit<User, "id" | "storeId" | "createdAt"> & {
  password?: string;
  pin?: string;
  storeId?: string;
  storeIds?: string[];
  tenantId?: string;
};

export const remoteStoreApi = {
  getCurrentStore: () => apiRequest<Store>("store", { auth: "merchant" }),
  getStoreSettings: () => apiRequest<StoreSettings>("store/settings", { auth: "merchant" }),
  updateStore: (patch: Partial<Store>) => apiRequest<Store>("store", {
    method: "PATCH", body: patch, auth: "merchant",
  }),
  updateStoreSettings: (settings: StoreSettings) => apiRequest<StoreSettings>("store/settings", {
    method: "PATCH", body: { settings }, auth: "merchant",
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
  createUser: (data: CreateUserInput) => {
    if (!data.password) throw new Error("A password is required for a new user");
    return apiRequest<User>("users", { method: "POST", body: data, auth: "merchant" });
  },
  updateUser: (id: string, patch: Partial<Omit<User, "id" | "storeId" | "createdAt">> & { pin?: string }) =>
    apiRequest<User>(`users/${id}`, { method: "PATCH", body: patch, auth: "merchant" }),
  setUserActive: (id: string, active: boolean) => apiRequest<User>(`users/${id}`, {
    method: "PATCH", body: { active }, auth: "merchant",
  }),
};
