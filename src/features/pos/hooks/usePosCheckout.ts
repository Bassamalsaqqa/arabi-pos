import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useStore } from "@/app/StoreProvider";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { authTokens } from "@/services/authTokens";
import { documentScope } from "@/services/preferences";
import { ApiError } from "@/services/http";
import { runtimeConfig } from "@/config/env";
import { api } from "@/services/api";
import { orderBody } from "@/services/approvalOperation";
import type { PaymentReview, SaleReviewStatus } from "@/types/ownerSettlement";
import { TenderBusy, withCheckoutLock } from "@/services/tenderLock";
import { acceptedCommand, acceptedKey, cashReturnKey, CashReviewConflict, clearReviewedCash, finishCheckout, pendingCheckout, pendingKey, retireCheckout, reviewedCash, startCheckout, ticketScope, type PendingCheckout } from "@/services/ticketStorage";
import type { CheckoutStock, Order, PinUser, Product } from "@/types";
import type { PosCartSnapshot } from "../types";
import { saleSupervisors, verifiedSaleItems } from "../utils/supervisorRecovery";
import { buildPosOrderInput } from "../utils/checkout";

function merchantLogin() {
  try { return authTokens.get("merchant"); }
  catch { return null; }
}

function saleOperation(command: PendingCheckout) {
  return { path: "orders", idempotencyKey: command.idempotencyKey, body: orderBody(command) };
}

function receivedMoney(command: PendingCheckout) {
  return command.payments.some(part => part.method === "cash" || (part.method === "card" && part.terminalConfirmed));
}

function accountOnly(command: PendingCheckout) {
  return command.payments.every(part => part.method === "debt" || part.method === "store_credit");
}

// A lookup by key alone must never clear a different tender after a conflict.
// Receipt rows may be returned out of order. Compare each part, including duplicates.
function matchesReceipt(saved: PendingCheckout, posted: Order) {
  const parts = (payments: PendingCheckout["payments"]) => payments.map(part => JSON.stringify([
    part.method, part.amount, part.tenderedAmount, part.changeAmount ?? 0, part.terminalReference?.trim() || null,
  ])).sort();
  const lines = (items: PendingCheckout["items"]) => items.map(item => JSON.stringify([item.productId, item.quantity])).sort();
  return Array.isArray(posted.payments) && (saved.customerId ?? null) === (posted.customerId ?? null)
    && JSON.stringify(lines(saved.items)) === JSON.stringify(lines(posted.items))
    && JSON.stringify(parts(saved.payments)) === JSON.stringify(parts(posted.payments));
}

export function usePosCheckout(scope: string, userId: string, sessionId: string | undefined,
  onCompleted: (order: Order, clear: boolean) => void, onSettled: () => void, approvalRequired: boolean) {
  const qc = useQueryClient();
  const { register, restricted, refreshSession, requireSessionCheck, user, selectedStore } = useAuth();
  const storeId = selectedStore?.id;
  const registerId = register?.id;
  // A queued lock can outlive the keyed till. Bind work to this login even if
  // the same cashier signs back into the same branch and register.
  const login = useRef<(till: string) => boolean>();
  useLayoutEffect(() => {
    if (!storeId || user?.id !== userId || ticketScope(storeId, userId, registerId) !== scope) return;
    const owner = documentScope();
    const token = runtimeConfig.apiMode === "remote" ? merchantLogin() : null;
    // Never adopt the next readable token. Remount only after the session
    // recovery screen has rechecked the cashier with the API.
    if (runtimeConfig.apiMode === "remote" && !token) {
      requireSessionCheck();
      return;
    }
    login.current = till => till === scope && owner === documentScope()
      && (runtimeConfig.apiMode === "mock" || (!!token && token === merchantLogin()));
    return () => { login.current = undefined; };
  }, [scope, userId, user?.id, storeId, registerId, requireSessionCheck]);
  const currentSession = useCallback(() => login.current?.(scope) === true, [scope]);
  const { refresh } = useStore();
  const { t } = useI18n();
  const readState = useCallback(() => {
    try { return { pending: pendingCheckout(scope, userId, registerId ?? null), corrupt: false }; }
    catch { return { pending: null, corrupt: true }; }
  }, [scope, userId, registerId]);
  const [state, setState] = useState(readState);
  const { pending, corrupt } = state;
  const [busy, setBusy] = useState(false);
  // Keep the live decision in memory only, and bind it to the exact lookup and access mode.
  const [recovery, setRecovery] = useState<{ key: string; status: SaleReviewStatus; supervisors?: PinUser[]; items?: PendingCheckout["items"] }>();
  const mode = restricted ? "paused" : approvalRequired ? "review" : "active";
  const lookupKey = mode + "." + pending?.idempotencyKey;
  const ownerReview = pending && recovery?.key === lookupKey ? recovery.status : undefined;
  const unposted = !!ownerReview;
  const currentCashier = pending?.cashSessionId === sessionId && user?.role === "cashier" && user.id === userId
    && (!register || (register.active && register.storeId === storeId));
  const supervisors = ownerReview?.state === "unavailable" && currentCashier ? recovery?.supervisors : undefined;
  const verifiedItems = ownerReview ? recovery?.items : undefined;
  const discountApproval = ownerReview?.state === "none" && currentCashier && !!verifiedItems && !!pending && accountOnly(pending);
  const canSettle = restricted && !!pending && receivedMoney(pending);
  const verifying = useRef<PendingCheckout | null>();
  useLayoutEffect(() => {
    verifying.current = (canSettle && unposted) || supervisors?.length || discountApproval ? pending : null;
    return () => { verifying.current = null; };
  }, [pending, canSettle, unposted, supervisors, discountApproval]);
  const missingGrant = useRef("");
  const [reviewPrice, setReviewPrice] = useState(false);
  const lock = useRef(false);
  const checked = useRef("");
  const completed = useRef(onCompleted);
  completed.current = onCompleted;
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    let active = true;
    const current = () => active && currentSession();
    const verify = async () => {
      if (!current()) return;
      const review = reviewedCash(scope);
      if (!review) return;
      try {
        await api.orders.checkoutResult(review.key, review.cashSessionId);
      } catch (cause) {
        if (!current()) return;
        if (cause instanceof ApiError && cause.status === 422 && cause.fields?.reconciled) {
          if (clearReviewedCash(scope, review.key, review.lock)) settled.current();
          if (current()) toast.info(t("pos.reconciled"));
          return;
        }
        throw cause;
      }
      if (current()) toast.error(t("drawer.resolveLocal"));
    };
    const check = () => void verify().catch(error => {
      if (current()) toast.error(t(error instanceof CashReviewConflict ? "drawer.reviewClaimChanged" : "pos.lookupFailed"));
    });
    check();
    window.addEventListener("online", check);
    return () => { active = false; window.removeEventListener("online", check); };
  }, [scope, t, currentSession]);
  const reviewed = useCallback((command: PendingCheckout, error: unknown) => {
    if (!(error instanceof ApiError && error.status === 422 && error.fields?.reconciled)) return false;
    const current = readState();
    if (JSON.stringify(current.pending) !== JSON.stringify(command)) {
      setState(current);
      return true;
    }
    const { clear } = finishCheckout(scope, command.idempotencyKey, true);
    if (clear) settled.current();
    setRecovery(undefined);
    setState(readState());
    toast.info(t("pos.reconciled"));
    return true;
  }, [scope, readState, t]);

  const finish = useCallback(async (command: PendingCheckout, order: Order, stock?: CheckoutStock[]) => {
    const claim = () => currentSession() ? finishCheckout(scope, command.idempotencyKey, true, command) : null;
    const result = navigator.locks
      ? await navigator.locks.request(pendingKey(scope) + ".receipt", claim)
      : claim();
    if (!result || !currentSession()) return;
    const { clear, original } = result;
    setState(original ? { pending: null, corrupt: false } : readState());
    setRecovery(undefined);
    setReviewPrice(false);
    if (original) completed.current(order, clear);
    const queryKey = ["products", "pos", order.storeId];
    // A peer may already have recovered this ticket while our POST was delayed.
    // A supervisor settlement also hands us a receipt without live quantities.
    if (!original || !stock) {
      const current = await api.orders.recoverCheckout(command.idempotencyKey, command.cashSessionId, command).catch(() => null);
      if (!currentSession()) return;
      stock = current?.data?.id === order.id ? current.stock : undefined;
    }
    const balances = new Map<string, CheckoutStock>(stock?.map(row => [row.productId, row]));
    const touched = new Set(order.items.map(line => line.productId));
    if (balances.size === touched.size && order.items.every(line => balances.has(line.productId))) {
      const filter = { queryKey, exact: true };
      // Keep a late catalogue response from undoing the checkout. Recovery can
      // also finish before the first catalogue load, which must be allowed to finish.
      const query = qc.getQueryCache().find(filter);
      if (query?.state.fetchStatus === "fetching") {
        if (query.state.data === undefined) await query.promise?.catch(() => undefined);
        else await qc.cancelQueries(filter);
      }
      if (!currentSession()) return;
      qc.setQueryData<Product[]>(queryKey, products => products?.map(product => {
        const row = balances.get(product.id);
        if (!row || product.storeId !== order.storeId || (product.stockVersion ?? 0) > row.stockVersion) return product;
        return { ...product, trackStock: row.trackStock, stockQty: row.stockQty, stockVersion: row.stockVersion };
      }));
    } else {
      // Older servers and missing products cannot supply a complete snapshot.
      void qc.invalidateQueries({ queryKey, exact: true });
    }
    for (const key of ["orders", "report", "reports", "dashboard", "inventory", "customers", "debts", "customer-account", "customer-balances", "session", "products"]) {
      void qc.invalidateQueries({ queryKey: [key], refetchType: "none" });
    }
    if (order.heldOrderId) void qc.invalidateQueries({ queryKey: ["held-orders"] });
  }, [scope, qc, readState, currentSession]);

  const settle = useCallback(async (saved: PendingCheckout, posted: Order, stock?: CheckoutStock[]) => {
    const expectedRegister = saved.expectedRegisterId === undefined ? registerId ?? null : saved.expectedRegisterId;
    if (!posted?.id || !posted.receiptNumber || !posted.items?.length || posted.storeId !== storeId
      || saved.cashSessionId !== posted.cashSessionId || !matchesReceipt(saved, posted)
      || saved.cashierId !== posted.cashierId || (runtimeConfig.apiMode === "remote" && expectedRegister !== (posted.registerId ?? null))) {
      throw new Error("Check the original ticket");
    }
    await finish(saved, posted, stock);
  }, [finish, storeId, registerId]);

  const send = async (command: PendingCheckout, approvalToken?: string, decision?: PaymentReview) => {
    if (!currentSession()) return;
    const recovering = !!pending && runtimeConfig.apiMode === "remote";
    try {
      if (decision) {
        const posted = await api.staffAccess.settleReviewed(saleOperation(command), decision);
        if (!("receiptNumber" in posted)) throw new Error("Expected the saved receipt");
        await settle(command, posted);
        return;
      }
      const input = { ...command, approvalToken };
      if (recovering && !storeId) throw new Error("Check the original store");
      const { data, stock } = recovering ? await api.orders.checkout(input, storeId) : await api.orders.checkout(input);
      await settle(command, data, stock);
    } catch (error) {
      if (!currentSession() || reviewed(command, error)) return;
      const { fields, status } = error as { status?: number; fields?: Record<string, string[]> };
      // A rejected decision or missing grant cannot undo receipt of money. Check the original
      // key again, including after a lost reply, before showing any further action.
      if (decision || (pending && error instanceof ApiError && status === 422 && fields?.approval
        && ((!approvalToken && receivedMoney(command)) || accountOnly(command)))) {
        if (fields?.approval) missingGrant.current = command.idempotencyKey;
        setRecovery(undefined);
        setState(readState());
        if (decision) toast.error(t(status === 422 ? "access.checkPayment" : "access.notPosted"));
        return;
      }
      if (runtimeConfig.apiMode === "mock" || (error instanceof ApiError && status === 422 && fields && !fields.idempotencyKey)) {
        if (!stillCurrent(command)) return;
        if (recovering) {
          // A bare 422 (including from an older API) cannot rule out a delayed original.
          const identity = [command.idempotencyKey, storeId, userId, registerId ?? "", command.cashSessionId];
          if (!(error instanceof ApiError) || error.code !== "checkout_rejected"
            || JSON.stringify(fields?.rejectedCheckout) !== JSON.stringify(identity)) {
            setRecovery(undefined);
            setState(readState());
            toast.error(t("pos.lookupFailed"));
            return;
          }
          retireCheckout(scope, command);
        } else {
          finishCheckout(scope, command.idempotencyKey, false);
        }
        setState(readState());
        const stale = Object.keys(fields ?? {}).some(k => k.startsWith("items.") || k === "delta");
        setReviewPrice(stale && !fields?.delta);
        if (fields?.delta) {
          // Keep payment blocked until the competing sale's stock is visible.
          await qc.invalidateQueries({ queryKey: ["products", "pos"] });
          if (!currentSession()) return;
        } else if (stale) {
          void qc.invalidateQueries({ queryKey: ["products"] });
          void qc.invalidateQueries({ queryKey: ["modifierGroups"] });
        }
        if (fields?.approval || Object.keys(fields ?? {}).some(key => /^payments\.\d+\.method$/.test(key))) {
          await refresh().catch(() => undefined);
          if (!currentSession()) return;
        }
        if (fields?.register) {
          void qc.invalidateQueries({ queryKey: ["registers"] });
          void refreshSession().catch(() => undefined);
        }
        if (fields?.cashSessionId) void qc.invalidateQueries({ queryKey: ["session"] });
        if (fields?.customerId || fields?.payments) void qc.invalidateQueries({ queryKey: ["customers"] });
        if (fields?.heldOrderId) void qc.invalidateQueries({ queryKey: ["held-orders"] });
        toast.error(t(Object.keys(fields ?? {}).some(k => /\.(scannedCodes|chosenCodes|expectedUnit)$/.test(k)) ? "pos.rescan" : stale ? "pos.changedPrice" : fields?.heldOrderId ? "pos.claim.ended"
          : fields?.register ? "pos.checkRegister" : fields?.cashSessionId ? "orders.refundDialog.requireSession"
          : fields?.customerId ? "pos.checkCredit" : fields?.approval ? "pos.checkApproval" : "pos.checkPayment"));
        return;
      }
      setRecovery(undefined);
      setState(readState());
    }
  };

  // Storage events can arrive while the lookup or the posting lock is busy.
  // A decision belongs only to the exact payment the cashier saw.
  const stillCurrent = useCallback((command: PendingCheckout) => {
    const next = readState();
    if (JSON.stringify(next.pending) === JSON.stringify(command)) return true;
    checked.current = "";
    setRecovery(undefined);
    setState(next);
    return false;
  }, [readState]);

  const lookup = useCallback(async (command: PendingCheckout) => {
    if (lock.current || !currentSession()) return;
    lock.current = true;
    setBusy(true);
    setRecovery(undefined);
    const key = mode + "." + command.idempotencyKey;
    checked.current = key;
    try {
      const { data, stock } = await api.orders.recoverCheckout(command.idempotencyKey, command.cashSessionId, command);
      if (!currentSession()) return;
      if (data !== null) {
        await settle(command, data, stock);
        return;
      }
      let status: SaleReviewStatus = { state: "none" };
      let supervisors: PinUser[] | undefined;
      let items: PendingCheckout["items"] | undefined;
      const denied = missingGrant.current === command.idempotencyKey;
      if (mode !== "paused" && user?.role === "cashier" && receivedMoney(command) && (mode === "review" || denied)) {
        status = await api.staffAccess.resumeSaleReview(saleOperation(command));
        if (!currentSession()) return;
        if (status.state === "unavailable" && storeId && user.id === userId) {
          missingGrant.current = command.idempotencyKey;
          // Only a server-matched interruption qualifies. An ordinary missing grant does not.
          try {
            items = verifiedSaleItems(scope, command, storeId, userId, registerId);
            if (items) supervisors = await saleSupervisors(command, storeId, currentSession);
          } catch { if (currentSession()) toast.error(t("pos.lookupFailed")); }
        }
        if (denied && status.state === "none") status = { state: "unavailable" };
      }
      // No cash or card was received. Renew the discount approval through the
      // normal checkout path, never through a received-payment settlement.
      if (denied && mode !== "paused" && accountOnly(command) && storeId) {
        items = verifiedSaleItems(scope, command, storeId, userId, registerId);
      }
      if (currentSession() && stillCurrent(command)) setRecovery({ key, status, supervisors, items });
    } catch (error) {
      if (currentSession() && !reviewed(command, error)) toast.error(t("pos.lookupFailed"));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, [settle, reviewed, stillCurrent, currentSession, t, mode, user?.role, user?.id, userId, storeId, scope, registerId]);

  const isSaleCurrent = () => currentSession() && !!pending && verifying.current === pending && stillCurrent(pending);

  async function verifySupervisor(person: PinUser) {
    if (!pending || !storeId || !isSaleCurrent()) throw new Error("Sale changed");
    const { data, stock } = await api.orders.recoverCheckout(pending.idempotencyKey, pending.cashSessionId, pending);
    if (!isSaleCurrent()) throw new Error("Sale changed");
    if (data !== null) {
      await settle(pending, data, stock);
      return false;
    }
    const status = await api.staffAccess.resumeSaleReview(saleOperation(pending));
    const current = status.state === "unavailable" && await saleSupervisors(pending, storeId, isSaleCurrent);
    if (!current || !current.some(item => item.id === person.id && item.role === person.role
      && item.name === person.name && item.username === person.username)
      || !isSaleCurrent() || !verifiedSaleItems(scope, pending, storeId, userId, registerId)) {
      throw new Error("Check the original payment");
    }
    return true;
  }

  useEffect(() => {
    if (pending && !busy && lookupKey !== checked.current) void lookup(pending);
  }, [busy, pending, lookup, lookupKey]);
  const refreshSavedSale = useCallback(() => {
    if (lock.current) return false;
    const next = readState();
    // Losing the record after a read error is not proof the sale was resolved.
    if (corrupt && !next.pending) return false;
    if (corrupt || next.corrupt || JSON.stringify(pending) !== JSON.stringify(next.pending)) {
      checked.current = "";
      setRecovery(undefined);
    }
    setState(next);
    return !!next.pending;
  }, [corrupt, pending, readState]);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === pendingKey(scope) || (pending && event.key === acceptedKey(scope))) refreshSavedSale();
      // Device identity lives outside the ticket scope. Ignore unrelated writes
      // without dismissing a valid confirmation or relying on a particular key.
      else if (pending && !lock.current) stillCurrent(pending);
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [scope, pending, refreshSavedSale, stillCurrent]);

  async function run(cart?: PosCartSnapshot, approvalToken?: string, decision?: PaymentReview) {
    if (lock.current || corrupt || (cart && (!sessionId || !userId || pending))) return;
    lock.current = true;
    setBusy(true);
    try {
      const admit = () => {
        if (!currentSession()) return;
        if (!cart) {
          if (!pending || !unposted || restricted || !stillCurrent(pending)) return;
          if (approvalToken && (!discountApproval || verifying.current !== pending || !storeId
            || !verifiedSaleItems(scope, pending, storeId, userId, registerId))) return;
          checked.current = "";
          return () => send(pending, approvalToken, decision);
        }
        const current = readState();
        if (current.corrupt || current.pending) {
          setState(current);
          return;
        }
        if ((cart.payments.length || cart.cashReceived > 0) && acceptedCommand(scope) !== cart.commandId) throw new Error("Recorded payment changed");
        // A peer can begin returning cash without changing the accepted command.
        if (!storeId || (cart.commandId && localStorage.getItem(cashReturnKey(ticketScope(storeId, userId), cart.commandId)) !== null)) return;
        const command = startCheckout(scope, {
          ...buildPosOrderInput(cart, userId, sessionId!, cart.commandId), expectedRegisterId: registerId ?? null,
        }, cart.ticketId);
        checked.current = "";
        if (restricted) {
          setState(readState());
          return;
        }
        return () => send(command, approvalToken, decision);
      };
      await withCheckoutLock(scope, admit, cart ? "claim" : "retry");
    } catch (error) {
      if (!currentSession()) return;
      setState(readState());
      toast.error(t(error instanceof TenderBusy ? "pos.finishOtherTab" : "pos.storageFailed"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return {
    busy, pending, unposted, corrupt, reviewPrice, ownerReview, supervisors, verifySupervisor, discountApproval, verifiedItems, canSettle,
    approveDiscount: (token: string) => { if (discountApproval && token) void run(undefined, token); },
    dismissReview: () => setReviewPrice(false),
    submit: (cart: PosCartSnapshot, token?: string) => void run(cart, token),
    check: () => pending && stillCurrent(pending) && void lookup(pending),
    isSaleCurrent,
    retryRead: () => corrupt && refreshSavedSale(),
    retry: () => { if (ownerReview?.state === "none") void run(); },
    recordReviewed: () => { if (ownerReview?.state === "approved") void run(undefined, undefined, ownerReview.review); },
    settle,
  };
}
