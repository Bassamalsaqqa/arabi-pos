import { useEffect, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { HeldOrder, Product } from "@/types";
import { createClientId } from "@/utils/runtime";
import type { PosCart } from "./usePosCart";

// A duplicate of an open browser tab can inherit its session storage.
function useExclusiveTab(id?: string) {
  const [owner, setOwner] = useState<string>();
  useEffect(() => {
    if (!id || !navigator.locks) return;
    const controller = new AbortController();
    let finish: (() => void) | undefined;
    void navigator.locks.request("pos.held." + id, { signal: controller.signal }, () =>
      new Promise<void>(release => {
        setOwner(id);
        finish = release;
      })).catch(() => {});
    return () => {
      controller.abort();
      finish?.();
      setOwner(undefined);
    };
  }, [id]);
  return !id || !navigator.locks || owner === id;
}

export function useHeldOrders(scope: string, cart: PosCart, products: Map<string, Product>, show: () => void, clear: () => void) {
  const { register, abilities } = useAuth();
  const { t } = useI18n();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const expectedRegisterId = register?.id ?? null;
  const { heldOrderId, heldClaimKey, heldClaimId } = cart.snapshot;
  const exclusive = useExclusiveTab(heldOrderId);
  const canRecover = abilities.includes("*") || abilities.includes("pos.void");
  const keyFor = (id: string) => scope + ".claim." + id;
  const refresh = () => qc.invalidateQueries({ queryKey: ["held-orders"] });
  const held = useInfiniteQuery({
    queryKey: ["held-orders", "list"], initialPageParam: "",
    queryFn: ({ pageParam }) => api.heldOrders.page(pageParam),
    getNextPageParam: page => page.nextCursor, enabled: open, staleTime: 0,
  });
  const current = useQuery({
    queryKey: ["held-orders", "claim", heldOrderId], enabled: !!heldOrderId,
    queryFn: () => api.heldOrders.getById(heldOrderId!), staleTime: 0, retry: false,
    refetchOnWindowFocus: "always", refetchOnReconnect: "always",
    refetchInterval: heldOrderId ? 15_000 : false,
  });
  useEffect(() => {
    if (!heldOrderId) return;
    const check = () => { void qc.invalidateQueries({ queryKey: ["held-orders", "claim", heldOrderId] }); };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [heldOrderId, qc]);
  const ended = !!heldOrderId && ((current.isSuccess && (!heldClaimKey || !heldClaimId || current.data.claim?.id !== heldClaimId))
    || (current.error instanceof ApiError && current.error.status === 404));
  const valid = !heldOrderId || (exclusive && !ended && current.isSuccess && !current.isFetching);

  const resume = useMutation({
    networkMode: "always",
    mutationFn: async (id: string) => {
      const key = sessionStorage.getItem(keyFor(id)) || createClientId();
      sessionStorage.setItem(keyFor(id), key);
      const order = await api.heldOrders.claim(id, key, expectedRegisterId);
      return { order, key };
    },
    onSuccess: ({ order, key }) => {
      if (cart.lines.length || !order.claim) { toast.error(t("pos.existingDraft")); return; }
      qc.setQueryData(["held-orders", "claim", order.id], order);
      const lines = order.items.map(item => {
        const current = products.get(item.productId);
        return {
          key: item.id, chosenCodes: item.chosenCodes ?? undefined, scannedCodes: item.scannedCodes ?? undefined,
          quantity: item.quantity, discount: item.discount, modifiers: item.modifiers,
          product: {
            id: item.productId, storeId: order.storeId, categoryId: "", active: false, modifierGroupIds: [],
            ...current, name: item.name, nameAr: item.nameAr, price: item.unitPrice,
            // Older holds lack unit and code snapshots. Only a live, available product can be sold.
            unit: item.unit ?? current?.unit, sku: item.sku ?? current?.sku, barcode: item.barcode ?? current?.barcode,
          },
        };
      });
      cart.restoreSnapshot({
        lines, heldOrderId: order.id, heldLabel: order.ticketLabel, heldClaimKey: key, heldClaimId: order.claim.id,
        note: order.note, customerId: order.customerId, orderDiscount: order.orderDiscount,
        paymentMethod: order.paymentMethod, cashReceived: 0, changeDue: 0, payments: [],
      });
      setOpen(false);
      show();
      toast.success(t("pos.cartResumed"));
    },
    onError: (error, id) => {
      if (error instanceof ApiError && [404, 422].includes(error.status)) sessionStorage.removeItem(keyFor(id));
      void held.refetch();
      toast.error(t("pos.claim.retry"));
    },
  });
  const release = useMutation({
    networkMode: "always",
    mutationFn: ({ id, claimId, claimKey, reason }: { id: string; claimId: string; claimKey?: string; reason?: string }) =>
      api.heldOrders.release(id, { claimId, claimKey, expectedRegisterId, reason, confirmedUnpaid: true }),
    onSuccess: (_, { id, claimKey }) => {
      sessionStorage.removeItem(keyFor(id));
      if (claimKey) clear();
      toast.success(t("pos.claim.released"));
      void refresh();
    },
    onError: () => { void refresh(); toast.error(t("pos.claim.retry")); },
  });
  const cancel = useMutation({
    networkMode: "always", mutationFn: api.heldOrders.cancel,
    onSuccess: (_, id) => { sessionStorage.removeItem(keyFor(id)); void refresh(); },
    onError: () => { void refresh(); toast.error(t("pos.claim.retry")); },
  });
  const pending = resume.isPending || release.isPending || cancel.isPending;
  return {
    open, setOpen, held, canRecover, valid, ended, exclusive, pending, current,
    canResume: (ticket: HeldOrder) => !ticket.claim || !!sessionStorage.getItem(keyFor(ticket.id)),
    resume: (id: string) => { if (!pending && !cart.lines.length) resume.mutate(id); },
    cancel: (id: string) => { if (!pending) cancel.mutate(id); },
    recover: (id: string, claimId: string, reason: string) => {
      if (canRecover && !pending && reason.trim()) release.mutate({ id, claimId, reason: reason.trim() });
    },
    clear: () => {
      if (cart.locked || cart.paidCash || pending) return;
      if (!heldOrderId) { clear(); toast.success(t("pos.cartVoided")); return; }
      if (ended) { sessionStorage.removeItem(keyFor(heldOrderId)); clear(); return; }
      if (valid && heldClaimKey && heldClaimId) release.mutate({ id: heldOrderId, claimKey: heldClaimKey, claimId: heldClaimId });
    },
  };
}
