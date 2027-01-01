import { SessionRecovery } from "@/features/auth/SessionRecovery";
import { SessionQueries } from "./SessionQueries";
import { Navigate, useLocation } from "react-router-dom";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useAuth } from "./AuthProvider";
import { firstAllowedRoute, hasAbility, type AppAbility } from "./abilities";

export function ProtectedRoute({ children, ability }: { children: ReactNode; ability?: AppAbility }) {
  const { user, selectedStore, abilities, loading, unavailable, signedOut } = useAuth();
  const location = useLocation();
  const previousBranch = useRef(selectedStore?.id);
  const changedBranch = previousBranch.current && selectedStore && previousBranch.current !== selectedStore.id;
  const clearRecord = !!changedBranch && !!(location.search || location.hash || location.state);
  useLayoutEffect(() => {
    if (!clearRecord) previousBranch.current = selectedStore?.id;
  }, [clearRecord, selectedStore?.id]);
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
    return <Navigate to="/select-store" state={{ destination: location.pathname }} replace />;
  }
  if (!hasAbility(abilities, ability)) {
    const fallback = changedBranch && hasAbility(abilities, "pos.sell") ? "/orders" : firstAllowedRoute(abilities);
    return <Navigate to={fallback} replace />;
  }
  // Drop record links before mounting any queries against the new branch.
  if (clearRecord) {
    return <Navigate to={location.pathname} replace />;
  }
  return <SessionQueries key={[user.tenantId, user.id, selectedStore?.id, user.role, ...abilities].join(":")}>{children}</SessionQueries>;
}
