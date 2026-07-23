import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { api } from "@/services/api";
import type { Order, User } from "@/types";
import type { PosCartSnapshot } from "../types";
import { buildPosOrderInput } from "../utils/checkout";

export function usePosCheckout(
  user: User | null | undefined,
  cashSessionId: string | undefined,
  onCompleted: (order: Order) => void,
) {
  const queryClient = useQueryClient();
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);

  return useMutation({
    mutationFn: async ({ cart, approvalToken }: { cart: PosCartSnapshot; approvalToken?: string }) => {
      if (!user) throw new Error("no user");
      if (!cashSessionId) throw new Error("cashSessionId is required to complete a POS sale");
      const fingerprint = JSON.stringify(cart);
      if (!pending.current || pending.current.fingerprint !== fingerprint) {
        pending.current = {
          fingerprint,
          key: globalThis.crypto?.randomUUID?.() ?? `checkout-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        };
      }
      return api.orders.create({
        ...buildPosOrderInput(cart, user.id, cashSessionId, pending.current.key),
        approvalToken,
      });
    },
    onSuccess: (order) => {
      pending.current = null;
      onCompleted(order);
      queryClient.invalidateQueries();
    },
  });
}
