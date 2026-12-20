import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useStore } from "@/app/StoreProvider";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { ApiError } from "@/services/http";
import { runtimeConfig } from "@/config/env";
import { api } from "@/services/api";
import { acceptedCommand, clearReviewedCash, finishCheckout, reviewedCash, pendingCheckout, pendingKey, startCheckout, type PendingCheckout } from "@/services/ticketStorage";
import type { CheckoutStock, Order, Product } from "@/types";
import type { PosCartSnapshot } from "../types";
import { buildPosOrderInput } from "../utils/checkout";

function initialState(scope: string) {
  try { return { pending: pendingCheckout(scope), corrupt: false }; }
  catch { return { pending: null, corrupt: true }; }
}

export function usePosCheckout(scope: string, userId: string, sessionId: string | undefined, onCompleted: (order: Order, clear: boolean) => void, onSettled: () => void) {
  const qc = useQueryClient();
  const { register, restricted, refreshSession } = useAuth();
  const { refresh } = useStore();
  const { t } = useI18n();
  const [state, setState] = useState(() => initialState(scope));
  const { pending, corrupt } = state;
  const [busy, setBusy] = useState(false);
  const [unposted, setUnposted] = useState(false);
  const [reviewPrice, setReviewPrice] = useState(false);
  const lock = useRef(false);
  const checked = useRef("");
  const completed = useRef(onCompleted);
  completed.current = onCompleted;
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    let active = true;
    const verify = async () => {
      const review = reviewedCash(scope);
      if (!review) return;
      try {
        await api.orders.checkoutResult(review.key, review.cashSessionId);
      } catch (cause) {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 422 && cause.fields?.reconciled) {
          if (clearReviewedCash(scope, review.key)) settled.current();
          toast.info(t("pos.reconciled"));
          return;
        }
        throw cause;
      }
      if (active) toast.error(t("drawer.resolveLocal"));
    };
    const check = () => void verify().catch(() => { if (active) toast.error(t("pos.lookupFailed")); });
    check();
    window.addEventListener("online", check);
    return () => { active = false; window.removeEventListener("online", check); };
  }, [scope, t]);
  const reviewed = useCallback((command: PendingCheckout, error: unknown) => {
    if (!(error instanceof ApiError && error.status === 422 && error.fields?.reconciled)) return false;
    if (pendingCheckout(scope)?.idempotencyKey !== command.idempotencyKey) {
      setState(initialState(scope));
      return true;
    }
    const { clear } = finishCheckout(scope, command.idempotencyKey, true);
    if (clear) settled.current();
    setUnposted(false);
    setState(initialState(scope));
    toast.info(t("pos.reconciled"));
    return true;
  }, [scope, t]);

  const finish = useCallback(async (command: PendingCheckout, order: Order, stock?: CheckoutStock[]) => {
    const claim = () => finishCheckout(scope, command.idempotencyKey, true);
    const { clear, original } = navigator.locks
      ? await navigator.locks.request(pendingKey(scope) + ".receipt", claim)
      : claim();
    setState({ pending: null, corrupt: false });
    setUnposted(false);
    setReviewPrice(false);
    if (original) completed.current(order, clear);
    const queryKey = ["products", "pos", order.storeId];
    // A peer may already have recovered this ticket while our POST was delayed.
    // A supervisor settlement also hands us a receipt without live quantities.
    if (!original || !stock) {
      const current = await api.orders.recoverCheckout(command.idempotencyKey, command.cashSessionId).catch(() => null);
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
  }, [scope, qc]);

  const send = async (command: PendingCheckout, approvalToken?: string) => {
    try {
      const { data, stock } = await api.orders.checkout({ ...command, approvalToken });
      await finish(command, data, stock);
    } catch (error) {
      if (reviewed(command, error)) return;
      const { fields, status } = error as { status?: number; fields?: Record<string, string[]> };
      if (runtimeConfig.apiMode === "mock" || (error instanceof ApiError && status === 422 && fields && !fields.idempotencyKey)) {
        // A validation response is a definite rejection. An interrupted response is not.
        finishCheckout(scope, command.idempotencyKey, false);
        setState({ pending: null, corrupt: false });
        const stale = Object.keys(fields ?? {}).some(k => k.startsWith("items.") || k === "delta");
        setReviewPrice(stale && !fields?.delta);
        if (fields?.delta) {
          // Keep payment blocked until the competing sale's stock is visible.
          await qc.invalidateQueries({ queryKey: ["products", "pos"] });
        } else if (stale) {
          void qc.invalidateQueries({ queryKey: ["products"] });
          void qc.invalidateQueries({ queryKey: ["modifierGroups"] });
        }
        if (fields?.approval || Object.keys(fields ?? {}).some(key => /^payments\.\d+\.method$/.test(key))) {
          await refresh().catch(() => undefined);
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
      setUnposted(false);
      setState(initialState(scope));
    }
  };

  const lookup = useCallback(async (command: PendingCheckout) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setUnposted(false);
    checked.current = command.idempotencyKey;
    try {
      const { data, stock } = await api.orders.recoverCheckout(command.idempotencyKey, command.cashSessionId);
      if (data) await finish(command, data, stock);
      else setUnposted(true);
    } catch (error) {
      if (!reviewed(command, error)) toast.error(t("pos.lookupFailed"));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, [finish, reviewed, t]);

  useEffect(() => {
    if (pending && !busy && pending.idempotencyKey !== checked.current) void lookup(pending);
  }, [busy, pending, lookup]);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === pendingKey(scope) && !lock.current) setState(initialState(scope));
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [scope]);

  async function run(cart?: PosCartSnapshot, approvalToken?: string) {
    if (lock.current || corrupt || (cart && (!sessionId || !userId || pending))) return;
    lock.current = true;
    setBusy(true);
    try {
      const execute = async () => {
        const saved = pendingCheckout(scope);
        if (cart && (cart.payments.length || cart.cashReceived > 0) && acceptedCommand(scope) !== cart.commandId) throw new Error("Recorded payment changed");
        if (saved && cart) {
          setState({ pending: saved, corrupt: false });
          return;
        }
        if (!cart && (!saved || !unposted || saved.idempotencyKey !== pending?.idempotencyKey)) return;
        const command = saved ?? startCheckout(scope, {
          ...buildPosOrderInput(cart!, userId, sessionId!, cart?.commandId), expectedRegisterId: register?.id ?? null,
        });
        checked.current = "";
        if (restricted) {
          setState(initialState(scope));
          return;
        }
        await send(command, approvalToken);
      };
      if (navigator.locks) await navigator.locks.request(pendingKey(scope), execute);
      else await execute();
    } catch {
      setState(initialState(scope));
      toast.error(t("pos.storageFailed"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return {
    busy, pending, unposted, corrupt, reviewPrice,
    dismissReview: () => setReviewPrice(false),
    submit: (cart: PosCartSnapshot, token?: string) => void run(cart, token),
    check: () => pending && void lookup(pending),
    retry: () => void run(),
    settle: async (saved: PendingCheckout, posted: Order) => {
      if (saved.cashSessionId !== posted.cashSessionId || saved.cashierId !== posted.cashierId) throw new Error("Check the original ticket");
      await finish(saved, posted);
    },
  };
}
