import { cents } from "./cart";
import type { CustomerLabel, PaymentMethod } from "@/types";

export function cardAmount(parts: { method: PaymentMethod; amount: number }[]) {
  return parts.reduce((sum, p) => sum + (p.method === "card" ? cents(p.amount) : 0), 0) / 100;
}

export function receiptCustomer(label: CustomerLabel) {
  const suffix = label.phoneEnding ? "••••" + label.phoneEnding : "#" + label.code;
  return label.name + " · \u2066" + suffix + "\u2069";
}
