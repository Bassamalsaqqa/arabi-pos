// Single barrel re-export so callers do `import { api } from "@/services/api"`.
// Swap implementations to fetch-based ones when the Laravel REST API is ready.

import { runtimeConfig } from "@/config/env";
import { authApi as mockAuthApi } from "./auth";
import { remoteAuthApi } from "./auth.remote";
import { storeApi as mockStoreApi } from "./store";
import { remoteStoreApi } from "./store.remote";
import { categoriesApi } from "./categories";
import { remoteCategoriesApi } from "./categories.remote";
import { productsApi } from "./products";
import { remoteProductsApi } from "./products.remote";
import { modifiersApi } from "./modifiers";
import { remoteModifiersApi } from "./modifiers.remote";
import { cashSessionsApi } from "./cashSessions";
import { remoteCashSessionsApi } from "./cashSessions.remote";
import { ordersApi } from "./orders";
import { remoteOrdersApi } from "./orders.remote";
import { heldOrdersApi } from "./heldOrders";
import { remoteHeldOrdersApi } from "./heldOrders.remote";
import { staffAccessApi } from "./staffAccess";
import { remoteStaffAccessApi } from "./staffAccess.remote";
import { expensesApi } from "./expenses";
import { remoteExpensesApi } from "./expenses.remote";
import { supplierBillsApi } from "./supplierBills";
import { remoteSupplierBillsApi } from "./supplierBills.remote";
import { customerDebtsApi } from "./customerDebts";
import { remoteCustomerDebtsApi } from "./customerDebts.remote";
import { reportsApi } from "./reports";
import { remoteReportsApi } from "./reports.remote";
import { adminApi as mockAdminApi } from "./admin";
import { remoteAdminApi } from "./admin.remote";
import { platformBillingApi } from "./platformBilling";
import { remotePlatformBillingApi } from "./platformBilling.remote";
import { stockCountsApi } from "./stockCounts";
import { remoteStockCountsApi } from "./stockCounts.remote";
import { purchaseOrdersApi } from "./purchaseOrders";
import { remotePurchaseOrdersApi } from "./purchaseOrders.remote";
import { inventoryTransfersApi } from "./inventoryTransfers";
import { remoteInventoryTransfersApi } from "./inventoryTransfers.remote";

const remote = runtimeConfig.apiMode === "remote";

export const api = {
  auth: remote ? remoteAuthApi : mockAuthApi,
  store: remote ? remoteStoreApi : mockStoreApi,
  categories: remote ? remoteCategoriesApi : categoriesApi,
  products: remote ? remoteProductsApi : productsApi,
  modifiers: remote ? remoteModifiersApi : modifiersApi,
  cashSessions: remote ? remoteCashSessionsApi : cashSessionsApi,
  orders: remote ? remoteOrdersApi : ordersApi,
  heldOrders: remote ? remoteHeldOrdersApi : heldOrdersApi,
  staffAccess: remote ? remoteStaffAccessApi : staffAccessApi,
  expenses: remote ? remoteExpensesApi : expensesApi,
  supplierBills: remote ? remoteSupplierBillsApi : supplierBillsApi,
  customerDebts: remote ? remoteCustomerDebtsApi : customerDebtsApi,
  reports: remote ? remoteReportsApi : reportsApi,
  admin: remote ? remoteAdminApi : mockAdminApi,
  platform: remote ? remotePlatformBillingApi : platformBillingApi,
  stockCounts: remote ? remoteStockCountsApi : stockCountsApi,
  purchaseOrders: remote ? remotePurchaseOrdersApi : purchaseOrdersApi,
  inventoryTransfers: remote ? remoteInventoryTransfersApi : inventoryTransfersApi,
};

export type Api = typeof api;
