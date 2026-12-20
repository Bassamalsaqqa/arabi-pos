import { remoteAuthApi } from "./auth.remote";
import { remoteStoreApi } from "./store.remote";
import { remoteCategoriesApi } from "./categories.remote";
import { remoteProductsApi } from "./products.remote";
import { remoteModifiersApi } from "./modifiers.remote";
import { remoteCashSessionsApi } from "./cashSessions.remote";
import { remoteOrdersApi } from "./orders.remote";
import { remoteHeldOrdersApi } from "./heldOrders.remote";
import { remoteStaffAccessApi } from "./staffAccess.remote";
import { remoteExpensesApi } from "./expenses.remote";
import { remoteSupplierBillsApi } from "./supplierBills.remote";
import { remoteCustomerDebtsApi } from "./customerDebts.remote";
import { remoteReportsApi } from "./reports.remote";
import { remoteAdminApi } from "./admin.remote";
import { remotePlatformBillingApi } from "./platformBilling.remote";
import { remoteStockCountsApi } from "./stockCounts.remote";
import { remotePurchaseOrdersApi } from "./purchaseOrders.remote";
import { remoteInventoryTransfersApi } from "./inventoryTransfers.remote";

export const api = {
  auth: remoteAuthApi,
  store: remoteStoreApi,
  categories: remoteCategoriesApi,
  products: remoteProductsApi,
  modifiers: remoteModifiersApi,
  cashSessions: remoteCashSessionsApi,
  orders: remoteOrdersApi,
  heldOrders: remoteHeldOrdersApi,
  staffAccess: remoteStaffAccessApi,
  expenses: remoteExpensesApi,
  supplierBills: remoteSupplierBillsApi,
  customerDebts: remoteCustomerDebtsApi,
  reports: remoteReportsApi,
  admin: remoteAdminApi,
  platform: remotePlatformBillingApi,
  stockCounts: remoteStockCountsApi,
  purchaseOrders: remotePurchaseOrdersApi,
  inventoryTransfers: remoteInventoryTransfersApi,
};
