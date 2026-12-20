import { SessionRecovery } from "@/features/auth/SessionRecovery";
import { SessionQueries } from "./SessionQueries";
import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "./AuthProvider";
import { hasAbility, type AppAbility } from "./abilities";

export function ProtectedRoute({ children, ability }: { children: ReactNode; ability?: AppAbility }) {
  const { user, selectedStore, abilities, loading, unavailable, signedOut } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }
  if (unavailable) return <SessionRecovery />;
  if (!user) return <Navigate to="/login" state={signedOut ? null : { from: location }} replace />;
  if (!selectedStore && location.pathname !== "/select-store") {
    return <Navigate to="/select-store" replace />;
  }
  if (!hasAbility(abilities, ability)) return <Navigate to={hasAbility(abilities, "pos.sell") ? "/pos" : "/login"} replace />;
  return <SessionQueries key={[user.tenantId, user.id, selectedStore?.id, user.role, ...abilities].join(":")}>{children}</SessionQueries>;
}
