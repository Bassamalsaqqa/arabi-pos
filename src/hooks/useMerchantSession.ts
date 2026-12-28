import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "@/app/AuthProvider";
import { runtimeConfig } from "@/config/env";
import { authTokens } from "@/services/authTokens";
import { documentScope } from "@/services/preferences";

function merchantLogin() {
  try { return authTokens.get("merchant"); }
  catch { return null; }
}

// Capture once per mounted workflow. A new login by the same person still
// requires a fresh inspection. Never put the credential in a query key.
export function useMerchantSession() {
  const { requireSessionCheck } = useAuth();
  const [ownsSession] = useState(() => {
    const owner = documentScope();
    const remote = runtimeConfig.apiMode === "remote";
    const token = remote ? merchantLogin() : null;
    if (remote && !token) return null;
    return () => owner === documentScope() && (!remote || token === merchantLogin());
  });
  const active = useRef(false);
  const current = useCallback(() => {
    if (!active.current) return false;
    if (ownsSession?.()) return true;
    // Withdraw the stale workflow, including a basket whose receipt lock
    // already cleared its journal. Only a verified remount may resume.
    active.current = false;
    requireSessionCheck();
    return false;
  }, [ownsSession, requireSessionCheck]);
  useLayoutEffect(() => {
    active.current = true;
    if (!ownsSession) current();
    return () => { active.current = false; };
  }, [ownsSession, current]);
  return current;
}
