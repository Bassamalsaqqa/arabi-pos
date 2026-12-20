import { SessionQueries } from "@/app/SessionQueries";
import { Navigate } from "react-router-dom";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/services/api";
import { authTokens } from "@/services/authTokens";
import type { AdminUser } from "@/services/api/admin";

export default function AdminProtectedRoute({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    const expire = () => { active = false; setAdmin(null); };
    const stop = authTokens.listen("admin");
    window.addEventListener("pos:admin-expired", expire);
    api.admin.current().then(value => { if (active) setAdmin(value); }).catch(expire);
    return () => { stop(); active = false; window.removeEventListener("pos:admin-expired", expire); };
  }, []);

  if (admin === undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }
  if (!admin) return <Navigate to="/admin/login" replace />;
  return <SessionQueries key={admin.id}>{children}</SessionQueries>;
}
