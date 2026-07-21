import { Navigate } from "react-router-dom";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/services/api";
import type { AdminUser } from "@/services/api/admin";

export default function AdminProtectedRoute({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null | undefined>(undefined);

  useEffect(() => {
    api.admin.current().then(setAdmin).catch(() => setAdmin(null));
  }, []);

  if (admin === undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }
  if (!admin) return <Navigate to="/admin/login" replace />;
  return <>{children}</>;
}
