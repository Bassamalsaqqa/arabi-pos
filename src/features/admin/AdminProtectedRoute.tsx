import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { SessionQueries } from "@/app/SessionQueries";
import { QueryState } from "@/components/QueryState";
import { api } from "@/services/api";
import { authTokens } from "@/services/authTokens";
import type { AdminUser } from "@/types/platform";

export default function AdminProtectedRoute({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null>();
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    setFailed(false);
    try {
      const current = await api.admin.current();
      if (id === sequence.current) setAdmin(current);
    } catch {
      if (id === sequence.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    const cancel = () => { sequence.current++; };
    const expire = () => { cancel(); setFailed(false); setAdmin(null); };
    const stop = authTokens.listen("admin");
    window.addEventListener("pos:admin-expired", expire);
    window.addEventListener("focus", refresh);
    void refresh();
    return () => {
      stop();
      cancel();
      window.removeEventListener("pos:admin-expired", expire);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  if (admin === null) return <Navigate to="/admin/login" replace />;
  if (admin === undefined) return <main className="grid min-h-dvh place-items-center px-4">
    <QueryState query={{ isError: failed, refetch: refresh }} />
  </main>;
  return <SessionQueries key={admin.id}>
    {failed && <QueryState query={{ isError: true, refetch: refresh }} />}
    {children}
  </SessionQueries>;
}
