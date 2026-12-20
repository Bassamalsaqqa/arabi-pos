import type { Product } from "@/types";

export function countByCategory(products: readonly Pick<Product, "categoryId">[]) {
  const counts = new Map<string, number>();
  for (const { categoryId } of products) {
    if (categoryId != null) counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
  }
  return counts;
}
