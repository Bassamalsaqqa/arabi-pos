import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "./AuthProvider";
import { hasAbility, type AppAbility } from "./abilities";

export function ProtectedRoute({ children, ability }: { children: ReactNode; ability?: AppAbility }) {
  const { user, selectedStore, stores, abilities, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (!selectedStore && stores.length !== 1 && location.pathname !== "/select-store") {
    return <Navigate to="/select-store" replace />;
  }
  if (!hasAbility(abilities, ability)) return <Navigate to="/" replace />;
  return <>{children}</>;
}
