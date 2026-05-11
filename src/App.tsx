import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";

import { I18nProvider } from "@/i18n/I18nProvider";
import { ThemeProvider } from "@/app/ThemeProvider";
import { ColorModeProvider } from "@/app/ColorModeProvider";
import { AuthProvider } from "@/app/AuthProvider";
import { StoreProvider } from "@/app/StoreProvider";
import { ProtectedRoute } from "@/app/ProtectedRoute";
import { AppShell } from "@/app/AppShell";

import LoginPage from "@/features/auth/LoginPage";
import SelectStorePage from "@/features/auth/SelectStorePage";
import DashboardPage from "@/features/dashboard/DashboardPage";
import PosPage from "@/features/pos/PosPage";
import OrdersPage from "@/features/orders/OrdersPage";
import CategoriesPage from "@/features/categories/CategoriesPage";
import ProductsPage from "@/features/products/ProductsPage";
import ModifiersPage from "@/features/modifiers/ModifiersPage";
import CashSessionsPage from "@/features/cash-sessions/CashSessionsPage";
import ReportsPage from "@/features/reports/ReportsPage";
import ExpensesPage from "@/features/expenses/ExpensesPage";
import SupplierBillsPage from "@/features/supplier-bills/SupplierBillsPage";
import CustomerDebtsPage from "@/features/customer-debts/CustomerDebtsPage";
import SettingsPage from "@/features/settings/SettingsPage";
import UsersPage from "@/features/users/UsersPage";
import AdminLoginPage from "@/features/admin/AdminLoginPage";
import AdminDashboardPage from "@/features/admin/AdminDashboardPage";
import AdminOverviewPage from "@/features/admin/AdminOverviewPage";
import AdminPlansPage from "@/features/admin/AdminPlansPage";
import AdminSubscriptionsPage from "@/features/admin/AdminSubscriptionsPage";
import AdminInvoicesPage from "@/features/admin/AdminInvoicesPage";
import AdminAuditPage from "@/features/admin/AdminAuditPage";
import AdminProtectedRoute from "@/features/admin/AdminProtectedRoute";

const Admin = ({ children }: { children: React.ReactNode }) => (
  <AdminProtectedRoute>{children}</AdminProtectedRoute>
);
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
});

const Protected = ({ children }: { children: React.ReactNode }) => (
  <ProtectedRoute>
    <AppShell>{children}</AppShell>
  </ProtectedRoute>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <I18nProvider>
      <ColorModeProvider>
      <AuthProvider>
        <StoreProvider>
          <ThemeProvider>
            <TooltipProvider delayDuration={150}>
              <Toaster />
              <Sonner position="top-center" richColors closeButton />
              <BrowserRouter>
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
                  <Route path="/" element={<Protected><DashboardPage /></Protected>} />
                  <Route path="/pos" element={<Protected><PosPage /></Protected>} />
                  <Route path="/orders" element={<Protected><OrdersPage /></Protected>} />
                  <Route path="/categories" element={<Protected><CategoriesPage /></Protected>} />
                  <Route path="/products" element={<Protected><ProductsPage /></Protected>} />
                  <Route path="/modifiers" element={<Protected><ModifiersPage /></Protected>} />
                  <Route path="/cash-sessions" element={<Protected><CashSessionsPage /></Protected>} />
                  <Route path="/reports" element={<Protected><ReportsPage /></Protected>} />
                  <Route path="/expenses" element={<Protected><ExpensesPage /></Protected>} />
                  <Route path="/supplier-bills" element={<Protected><SupplierBillsPage /></Protected>} />
                  <Route path="/customer-debts" element={<Protected><CustomerDebtsPage /></Protected>} />
                  <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
                  <Route path="/users" element={<Protected><UsersPage /></Protected>} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </BrowserRouter>
            </TooltipProvider>
          </ThemeProvider>
        </StoreProvider>
      </AuthProvider>
      </ColorModeProvider>
    </I18nProvider>
  </QueryClientProvider>
);

export default App;
