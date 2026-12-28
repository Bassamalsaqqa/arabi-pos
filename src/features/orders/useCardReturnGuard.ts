import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useAuth } from "@/app/AuthProvider";
import { api } from "@/services/api";
import { refundBody } from "@/services/approvalOperation";
import { ApiError } from "@/services/http";
import { getApiReachability, subscribeApiReachability } from "@/services/networkStatus";
import type { CardReturnClaim } from "@/types/cardReturns";
import type { Reversal } from "./components/ReversalApproval";

type Status = "checking" | "paused" | "review" | "ready" | "failed" | "changed" | "approval";

const pollMs = 10_000;
const timeoutMs = 4_000;
const sleepMs = 3_000;

// Compare ordered destinations and their original references. JSON field order can change on MySQL.
function matches(original: CardReturnClaim, fresh: CardReturnClaim) {
  const cards = original.cardDestinations ?? [];
  return fresh.replayed === true && fresh.id === original.id && fresh.kind === original.kind
    && fresh.orderId === original.orderId && fresh.number === original.number && fresh.currency === original.currency
    && fresh.cashSessionId === original.cashSessionId && fresh.registerId === original.registerId
    && fresh.cardCents === original.cardCents && fresh.cashCents === original.cashCents
    && fresh.payments.length === original.payments.length && original.payments.every((part, i) =>
      fresh.payments[i]?.method === part.method && fresh.payments[i]?.amountCents === part.amountCents)
    && cards.length === (fresh.cardDestinations?.length ?? 0) && cards.every((part, i) =>
      fresh.cardDestinations?.[i]?.paymentId === part.paymentId && fresh.cardDestinations[i].amountCents === part.amountCents
      && fresh.cardDestinations[i].terminalReference === part.terminalReference);
}

export function useCardReturnGuard(claim: CardReturnClaim | null | undefined, command: Reversal, key: string,
  approvalToken: string | undefined, suspended: boolean, currentSession: () => boolean) {
  const { user, selectedStore, register } = useAuth();
  const actorId = user?.id;
  const storeId = selectedStore?.id;
  const registerId = register?.id ?? null;
  const [status, setStatus] = useState<Status>("checking");
  const review = useRef(false);
  const resume = useRef<() => void>(() => undefined);
  const [attempt, setAttempt] = useState(0);
  const allowed = useRef<() => boolean>(() => false);

  useLayoutEffect(() => {
    if (!claim) return;
    if (claim.replayed || suspended) review.current = true;
    if (suspended) {
      setStatus("paused");
      return;
    }
    if (!key || !actorId || !storeId || claim.registerId !== registerId || registerId !== command.input.expectedRegisterId) {
      setStatus("changed");
      return;
    }
    const body = command.action === "pos.refund" ? refundBody(command.input)
      : { reason: command.input.reason, expectedRegisterId: command.input.expectedRegisterId };
    let focused = document.hasFocus();
    let connected = navigator.onLine;
    let reachable = getApiReachability() !== "offline";
    let frozen = false;
    let stopped = false;
    let request: AbortController | undefined;
    let scheduled = 0;
    let deadline = 0;
    let lastTick = Date.now();
    let lastCheck = 0;
    const foreground = () => !stopped && focused && connected && reachable && !frozen
      && navigator.onLine && document.visibilityState === "visible";

    // Invalidate synchronously, including handlers queued before React removes the controls.
    const invalidate = () => {
      clearTimeout(scheduled);
      clearTimeout(deadline);
      request?.abort();
      request = undefined;
      lastCheck = 0;
    };
    const fail = (reason: Status) => {
      invalidate();
      if (reason === "changed" || reason === "approval") stopped = true;
      review.current = true;
      setStatus(reason);
    };
    const check = async (): Promise<void> => {
      if (request) return;
      if (!foreground()) return restart();
      if (!currentSession()) return fail("changed");
      const current = new AbortController();
      request = current;
      const start = Date.now();
      deadline = window.setTimeout(() => fail("failed"), timeoutMs);
      try {
        const fresh = await api.orders.checkCardReturn(claim, body, key, approvalToken, current.signal);
        if (current.signal.aborted) return;
        if (!currentSession()) return fail("changed");
        clearTimeout(deadline);
        request = undefined;
        const now = Date.now();
        if (!foreground() || now < start || now - start >= timeoutMs || now - lastTick >= sleepMs) return restart();
        if (fresh.operatorId !== actorId || fresh.storeId !== storeId || !matches(claim, fresh)) return fail("changed");
        lastCheck = now;
        // A review screen has no physical payout prompt. Recheck on explicit unpaid confirmation.
        setStatus(review.current ? "review" : "ready");
        if (!review.current) scheduled = window.setTimeout(check, pollMs);
      } catch (cause) {
        if (current.signal.aborted) return;
        if (!currentSession()) return fail("changed");
        if (cause instanceof ApiError && cause.fields?.approval) return fail("approval");
        fail(cause instanceof ApiError && [401, 403, 404, 409, 422].includes(cause.status) ? "changed" : "failed");
      }
    };
    // Coalesce focus, pageshow, visibility and connectivity notifications from one wake.
    const restart = (interrupted = true): void => {
      if (stopped) return;
      invalidate();
      lastTick = Date.now();
      if (interrupted || !foreground()) review.current = true;
      if (!foreground()) {
        setStatus(!connected || !reachable ? "failed" : "paused");
        return;
      }
      setStatus("checking");
      scheduled = window.setTimeout(check, 120);
    };
    const interrupt = (event: Event) => {
      if (event.type === "blur" || event.type === "focus") focused = event.type === "focus";
      if (event.type === "offline" || event.type === "online") connected = event.type === "online";
      if (event.type === "freeze" || event.type === "resume") frozen = event.type === "freeze";
      flushSync(() => restart());
    };
    const windowEvents = ["blur", "focus", "offline", "online", "pageshow", "pagehide"];
    const documentEvents = ["visibilitychange", "freeze", "resume"];
    for (const name of windowEvents) window.addEventListener(name, interrupt);
    for (const name of documentEvents) document.addEventListener(name, interrupt);
    const unsubscribe = subscribeApiReachability(value => {
      if (value === "checking" || reachable === (value === "online")) return;
      reachable = value === "online";
      restart();
    });
    // OS sleep need not fire page lifecycle events. A long task also fails closed.
    const awake = (now: number) => now >= lastTick && now - lastTick < sleepMs;
    const timer = window.setInterval(() => {
      const now = Date.now();
      const stale = lastCheck && !review.current && now - lastCheck >= pollMs + timeoutMs;
      if ((lastCheck || request) && (!foreground() || !awake(now) || stale)) restart();
      lastTick = now;
    }, 1_000);
    allowed.current = () => {
      const now = Date.now();
      if (!currentSession()) return false;
      if (foreground() && lastCheck && awake(now) && now >= lastCheck && now - lastCheck < pollMs + timeoutMs) return true;
      restart();
      return false;
    };
    resume.current = () => {
      if (!foreground() || !currentSession()) return;
      review.current = false;
      restart(false);
    };
    restart(false);
    return () => {
      stopped = true;
      invalidate();
      allowed.current = () => false;
      resume.current = () => undefined;
      clearInterval(timer);
      unsubscribe();
      for (const name of windowEvents) window.removeEventListener(name, interrupt);
      for (const name of documentEvents) document.removeEventListener(name, interrupt);
    };
  }, [claim, command, key, actorId, registerId, storeId, approvalToken, suspended, attempt, currentSession]);

  return {
    status, review: status === "review", canProceed: () => allowed.current(),
    retry: () => setAttempt(n => n + 1),
    resumeUnpaid: () => resume.current(),
  };
}
