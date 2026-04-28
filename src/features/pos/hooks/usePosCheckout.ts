import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import type { User } from "@/types";
import type { PosCartSnapshot } from "../types";
import { buildPosOrderInput } from "../utils/checkout";

export function usePosCheckout(user: User | null | undefined, cashSessionId: string | undefined, onCompleted: () => void) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (cart: PosCartSnapshot) => {
      if (!user) throw new Error("no user");
      if (!cashSessionId) throw new Error("cashSessionId is required to complete a POS sale");
      return api.orders.create(buildPosOrderInput(cart, user.id, cashSessionId));
    },
    onSuccess: () => {
      onCompleted();
      queryClient.invalidateQueries();
    },
  });
}
