// Single barrel re-export so callers do `import { api } from "@/services/api"`.
// Swap implementations to fetch-based ones when the Laravel REST API is ready.

import { authApi } from "./auth";
import { storeApi } from "./store";
import { categoriesApi } from "./categories";
import { productsApi } from "./products";
import { modifiersApi } from "./modifiers";
import { cashSessionsApi } from "./cashSessions";
import { ordersApi } from "./orders";
import { expensesApi } from "./expenses";
import { supplierBillsApi } from "./supplierBills";
import { customerDebtsApi } from "./customerDebts";
import { reportsApi } from "./reports";
import { adminApi } from "./admin";
import { platformBillingApi } from "./platformBilling";

export const api = {
  auth: authApi,
  store: storeApi,
  categories: categoriesApi,
  products: productsApi,
  modifiers: modifiersApi,
  cashSessions: cashSessionsApi,
  orders: ordersApi,
  expenses: expensesApi,
  supplierBills: supplierBillsApi,
  customerDebts: customerDebtsApi,
  reports: reportsApi,
  admin: adminApi,
  platform: platformBillingApi,
};

export type Api = typeof api;
