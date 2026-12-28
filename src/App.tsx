import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

import { runtimeConfig } from "@/config/env";
import { authTokens } from "@/services/authTokens";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ThemeProvider } from "@/app/ThemeProvider";
import { ColorModeProvider } from "@/app/ColorModeProvider";
import { AuthProvider, useAuth } from "@/app/AuthProvider";
import { NetworkStatusProvider } from "@/app/NetworkStatusProvider";
import { StoreProvider } from "@/app/StoreProvider";
import { ProtectedRoute } from "@/app/ProtectedRoute";
import { AppShell } from "@/app/AppShell";
import type { AppAbility } from "@/app/abilities";

import AdminProtectedRoute from "@/features/admin/AdminProtectedRoute";
import NotFound from "./pages/NotFound";

const loadPosPage = () => import("@/features/pos/PosPage");

function preloadInitialPos() {
  if (runtimeConfig.apiMode !== "remote" || typeof window === "undefined") return;
  if (window.location.pathname !== "/pos") return;
  try {
    if (authTokens.get("merchant")) return loadPosPage();
  } catch {
    // Storage may be blocked. AuthProvider still owns session recovery.
  }
}

// Handle early rejection without replacing the promise. The authorized route must
// surface a failed stylesheet too, since retrying the import alone can skip CSS.
const initialPos = preloadInitialPos();
void initialPos?.catch(() => undefined);

const LoginPage = lazy(() => import("@/features/auth/LoginPage"));
const SelectStorePage = lazy(() => import("@/features/auth/SelectStorePage"));
const DashboardPage = lazy(() => import("@/features/dashboard/DashboardPage"));
const PosPage = lazy(() => initialPos ?? loadPosPage());
const OrdersPage = lazy(() => import("@/features/orders/OrdersPage"));
const CategoriesPage = lazy(() => import("@/features/categories/CategoriesPage"));
const ProductsPage = lazy(() => import("@/features/products/ProductsPage"));
const ModifiersPage = lazy(() => import("@/features/modifiers/ModifiersPage"));
const CashSessionsPage = lazy(() => import("@/features/cash-sessions/CashSessionsPage"));
const ReportsPage = lazy(() => import("@/features/reports/ReportsPage"));
const ExpensesPage = lazy(() => import("@/features/expenses/ExpensesPage"));
const SupplierBillsPage = lazy(() => import("@/features/supplier-bills/SupplierBillsPage"));
const CustomerDebtsPage = lazy(() => import("@/features/customer-debts/CustomerDebtsPage"));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage"));
const UsersPage = lazy(() => import("@/features/users/UsersPage"));
const StockCountsPage = lazy(() => import("@/features/stock-counts/StockCountsPage"));
const PurchaseOrdersPage = lazy(() => import("@/features/purchase-orders/PurchaseOrdersPage"));
const InventoryTransfersPage = lazy(() => import("@/features/inventory-transfers/InventoryTransfersPage"));
const AdminLoginPage = lazy(() => import("@/features/admin/AdminLoginPage"));
const AdminDashboardPage = lazy(() => import("@/features/admin/AdminDashboardPage"));
const AdminOverviewPage = lazy(() => import("@/features/admin/AdminOverviewPage"));
const AdminPlansPage = lazy(() => import("@/features/admin/AdminPlansPage"));
const AdminSubscriptionsPage = lazy(() => import("@/features/admin/AdminSubscriptionsPage"));
const AdminInvoicesPage = lazy(() => import("@/features/admin/AdminInvoicesPage"));
const AdminAuditPage = lazy(() => import("@/features/admin/AdminAuditPage"));
const AdminSettingsPage = lazy(() => import("@/features/admin/AdminSettingsPage"));

const Admin = ({ children }: { children: React.ReactNode }) => (
  <AdminProtectedRoute>{children}</AdminProtectedRoute>
);

const RouteFallback = () => (
  <div className="flex min-h-screen items-center justify-center bg-background" role="status" aria-live="polite">
    <div className="h-10 w-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
  </div>
);

const Protected = ({ children, ability }: { children: React.ReactNode; ability?: AppAbility }) => (
  <ProtectedRoute ability={ability}>
    <AppShell>{children}</AppShell>
  </ProtectedRoute>
);

function PosRoute() {
  const { loading } = useAuth();
  const [preloadError, setPreloadError] = useState<Error>();

  // ProtectedRoute won't render the lazy page while the session request is pending.
  // Surface a failed preload even if that request never finishes.
  useEffect(() => {
    if (loading) void initialPos?.catch(setPreloadError);
  }, [loading]);
  if (loading && preloadError) throw preloadError;

  return <Protected ability="pos.sell"><PosPage /></Protected>;
}

const App = () => (
    <I18nProvider>
      <ColorModeProvider>
      <NetworkStatusProvider>
       <AuthProvider>
        <StoreProvider>
          <ThemeProvider>
            <TooltipProvider delayDuration={150}>
              <Sonner />
              <BrowserRouter>
                <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/select-store" element={<ProtectedRoute><SelectStorePage /></ProtectedRoute>} />
                  <Route path="/admin/login" element={<AdminLoginPage />} />
                  <Route path="/admin" element={<Admin><AdminOverviewPage /></Admin>} />
                  <Route path="/admin/tenants" element={<Admin><AdminDashboardPage /></Admin>} />
                  <Route path="/admin/plans" element={<Admin><AdminPlansPage /></Admin>} />
                  <Route path="/admin/subscriptions" element={<Admin><AdminSubscriptionsPage /></Admin>} />
                  <Route path="/admin/invoices" element={<Admin><AdminInvoicesPage /></Admin>} />
                  <Route path="/admin/audit" element={<Admin><AdminAuditPage /></Admin>} />
                  <Route path="/admin/settings" element={<Admin><AdminSettingsPage /></Admin>} />
                  <Route path="/" element={<Protected ability="reports.read"><DashboardPage /></Protected>} />
                  <Route path="/pos" element={<PosRoute />} />
                  <Route path="/orders" element={<Protected ability="pos.sell"><OrdersPage /></Protected>} />
                  <Route path="/categories" element={<Protected ability="catalog.write"><CategoriesPage /></Protected>} />
                  <Route path="/products" element={<Protected ability="catalog.write"><ProductsPage /></Protected>} />
                  <Route path="/modifiers" element={<Protected ability="catalog.write"><ModifiersPage /></Protected>} />
                  <Route path="/cash-sessions" element={<Protected ability="pos.sell"><CashSessionsPage /></Protected>} />
                  <Route path="/reports" element={<Protected ability="reports.read"><ReportsPage /></Protected>} />
                  <Route path="/expenses" element={<Protected ability="expenses.write"><ExpensesPage /></Protected>} />
                  <Route path="/supplier-bills" element={<Protected ability="bills.pay"><SupplierBillsPage /></Protected>} />
                  <Route path="/customer-debts" element={<Protected ability="pos.sell"><CustomerDebtsPage /></Protected>} />
                  <Route path="/settings" element={<Protected ability="settings.manage"><SettingsPage /></Protected>} />
                  <Route path="/users" element={<Protected ability="users.manage"><UsersPage /></Protected>} />
                  <Route path="/stock-counts" element={<Protected ability="inventory.read"><StockCountsPage /></Protected>} />
                  <Route path="/purchase-orders" element={<Protected ability="inventory.adjust"><PurchaseOrdersPage /></Protected>} />
                  <Route path="/inventory-transfers" element={<Protected ability="inventory.adjust"><InventoryTransfersPage /></Protected>} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
                </Suspense>
              </BrowserRouter>
            </TooltipProvider>
          </ThemeProvider>
        </StoreProvider>
       </AuthProvider>
      </NetworkStatusProvider>
      </ColorModeProvider>
    </I18nProvider>
);

export default App;
