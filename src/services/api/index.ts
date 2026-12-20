// Demo and test selection. Remote builds resolve the Laravel services directly.
import { runtimeConfig } from "@/config/env";
import { api as remoteApi } from "./remote";
import { authApi as mockAuthApi } from "./auth";
import { storeApi as mockStoreApi } from "./store";
import { categoriesApi } from "./categories";
import { productsApi } from "./products";
import { modifiersApi } from "./modifiers";
import { cashSessionsApi } from "./cashSessions";
import { ordersApi } from "./orders";
import { heldOrdersApi } from "./heldOrders";
import { staffAccessApi } from "./staffAccess";
import { expensesApi } from "./expenses";
import { supplierBillsApi } from "./supplierBills";
import { customerDebtsApi } from "./customerDebts";
import { reportsApi } from "./reports";
import { adminApi as mockAdminApi } from "./admin";
import { platformBillingApi } from "./platformBilling";
import { stockCountsApi } from "./stockCounts";
import { purchaseOrdersApi } from "./purchaseOrders";
import { inventoryTransfersApi } from "./inventoryTransfers";

const mockApi = {
  auth: mockAuthApi,
  store: mockStoreApi,
  categories: categoriesApi,
  products: productsApi,
  modifiers: modifiersApi,
  cashSessions: cashSessionsApi,
  orders: ordersApi,
  heldOrders: heldOrdersApi,
  staffAccess: staffAccessApi,
  expenses: expensesApi,
  supplierBills: supplierBillsApi,
  customerDebts: customerDebtsApi,
  reports: reportsApi,
  admin: mockAdminApi,
  platform: platformBillingApi,
  stockCounts: stockCountsApi,
  purchaseOrders: purchaseOrdersApi,
  inventoryTransfers: inventoryTransfersApi,
};

export const api = runtimeConfig.apiMode === "remote" ? remoteApi : mockApi;
export type Api = typeof api;
