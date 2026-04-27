import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import type { User } from "@/types";
import type { PosCartSnapshot } from "../types";
import { cartTotal } from "../utils/cart";

export function usePosCheckout(user: User | null | undefined, onCompleted: () => void) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (cart: PosCartSnapshot) => {
      if (!user) throw new Error("no user");
      const total = cartTotal(cart.lines, cart.discount);

      return api.orders.create({
        cashierId: user.id,
        items: cart.lines.map((line) => ({
          productId: line.product.id,
          name: line.product.name,
          unitPrice: line.product.price,
          quantity: line.quantity,
          modifiers: line.modifiers,
        })),
        discount: cart.discount || 0,
        payments: [{
          method: cart.paymentMethod,
          amount: total,
          customerId: cart.paymentMethod === "debt" ? cart.customerId : undefined,
        }],
        customerId: cart.paymentMethod === "debt" ? cart.customerId : undefined,
      });
    },
    onSuccess: () => {
      onCompleted();
      queryClient.invalidateQueries();
    },
  });
}
