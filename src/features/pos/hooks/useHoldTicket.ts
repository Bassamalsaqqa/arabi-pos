import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useStore } from "@/app/StoreProvider";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CreateHeldOrderInput } from "@/services/api/heldOrders";
import { ApiError } from "@/services/http";
import { runtimeConfig } from "@/config/env";
import { acceptedCommand, completed, finishHold, holdKey, pendingHold, ticketClosed } from "@/services/ticketStorage";
import { MAX_TICKET_LINES } from "../utils/cart";
import type { PosCart } from "./usePosCart";

function restore(scope: string) {
  try { return { input: pendingHold(scope), corrupt: false }; }
  catch { return { input: null, corrupt: true }; }
}

export function useHoldTicket(scope: string, cart: PosCart, focus: () => void) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { register, refreshSession } = useAuth();
  const { refresh } = useStore();
  const [state, setState] = useState(() => restore(scope));
  const attempted = useRef(false);
  const lock = useRef(false);

  function complete(commandId: string) {
    const retired = finishHold(scope, commandId);
    if (cart.commandId === commandId || (retired && cart.ticketId === retired)) cart.clearCart();
    setState(restore(scope));
  }

  const { mutate, isPending } = useMutation({
    networkMode: "always",
    mutationFn: async ({ input, token }: { input: CreateHeldOrderInput; token?: string }) =>
      api.heldOrders.create({ ...input, approvalToken: token }),
    onSuccess: (order, { input }) => {
      complete(input.idempotencyKey);
      focus();
      void qc.invalidateQueries({ queryKey: ["held-orders"] });
      toast.success(t(order.status === "active" ? "pos.cartHeld" : "pos.held.unavailable"));
    },
    onError: async (error, { input }) => {
      if (error instanceof ApiError && error.code === "subscription_restricted") {
        // A matching hold would have replayed on the server. Keep the basket as an unpaid draft.
        if (pendingHold(scope)?.idempotencyKey === input.idempotencyKey) localStorage.removeItem(holdKey(scope));
        setState(restore(scope));
        return;
      }
      if (runtimeConfig.apiMode === "mock" || (error instanceof ApiError && error.status === 422 && error.fields && !error.fields.idempotencyKey)) {
        if (error instanceof ApiError && error.fields?.reconciled) {
          complete(input.idempotencyKey);
          toast.info(t("pos.reconciled"));
          return;
        }
        if (pendingHold(scope)?.idempotencyKey === input.idempotencyKey) localStorage.removeItem(holdKey(scope));
        void qc.invalidateQueries({ queryKey: ["products"] });
        void qc.invalidateQueries({ queryKey: ["registers"] });
        if (error instanceof ApiError && error.fields?.register) void refreshSession().catch(() => undefined);
        if (error instanceof ApiError && (error.fields?.approval || error.fields?.paymentMethod)) await refresh().catch(() => undefined);
        const fields = error instanceof ApiError ? error.fields : undefined;
        if (fields?.items && input.items.length > MAX_TICKET_LINES) {
          toast.error(locale === "ar" ? `لم تُعلّق الفاتورة. الحد الأقصى ${MAX_TICKET_LINES} سطر.`
            : `Ticket not held. The limit is ${MAX_TICKET_LINES} rows.`);
        } else {
          toast.error(t(fields?.approval ? "pos.checkApproval" : fields?.register ? "pos.checkRegister"
            : fields?.paymentMethod ? "pos.checkPayment" : fields?.customerId ? "pos.checkCredit" : "pos.changedPrice"));
        }
      }
      setState(restore(scope));
    },
    onSettled: () => { lock.current = false; },
  });

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === holdKey(scope) && !event.newValue) {
        setState(restore(scope));
        void qc.invalidateQueries({ queryKey: ["held-orders"] });
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [scope, qc]);

  useEffect(() => {
    if (!attempted.current && state.input) {
      attempted.current = true;
      lock.current = true;
      mutate({ input: state.input });
    }
  }, [state.input, mutate]);

  const draft = (): CreateHeldOrderInput => ({
    idempotencyKey: cart.commandId, expectedRegisterId: register?.id ?? null,
    items: cart.lines.map(({ product, quantity, modifiers, discount, scannedCodes, chosenCodes }) => ({
      productId: product.id, expectedUnitPrice: product.price, expectedUnit: product.unit, scannedCodes, chosenCodes, quantity, discount,
      modifiers: modifiers.map(m => ({ groupId: m.groupId, optionId: m.optionId, expectedDelta: m.priceDelta })),
    })),
    orderDiscount: cart.orderDiscount, note: cart.note || undefined,
    paymentMethod: cart.enabled[0], customerId: cart.customerId,
  });

  function submit(token?: string) {
    if (lock.current || state.corrupt) return;
    try {
      const saved = pendingHold(scope);
      if (!saved && (completed(scope, cart.commandId) || ticketClosed(scope, cart.ticketId) || acceptedCommand(scope)
        || !cart.lines.length || cart.lines.length > MAX_TICKET_LINES || cart.locked || cart.paidCash || !cart.enabled.length)) return;
      const input = saved ?? draft();
      if (!saved) localStorage.setItem(holdKey(scope), JSON.stringify({ ...input, ticketId: cart.ticketId }));
      attempted.current = true;
      lock.current = true;
      mutate({ input, token });
    } catch {
      setState(restore(scope));
      toast.error(t("pos.storageFailed"));
    }
  }
  return { draft, submit, isPending, unresolved: !!state.input, corrupt: state.corrupt };
}
