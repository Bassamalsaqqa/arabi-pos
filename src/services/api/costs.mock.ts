import type { Order, OrderItem, Product, PurchaseReceiptItem } from "@/types";
import { prorate } from "@/features/pos/utils/refundPreview";
import { minor, qtyUnits } from "@/utils/purchases";

export function receiptCost(row: PurchaseReceiptItem) {
  const units = qtyUnits(row.acceptedQuantity);
  const net = minor(row.netAmount);
  return {
    cost: row.discountAmount ? prorate(net, 1000, units) / 100 : row.unitCost,
    costBasis: row.discountAmount && (net * 1000) % units
      ? { amount: row.netAmount, quantity: row.acceptedQuantity } : undefined,
  };
}

export function matchesBasis(basis: NonNullable<Product["costBasis"]>, expected: unknown) {
  return !!expected && typeof expected === "object" && Object.keys(expected).length === 2
    && "amountCents" in expected && "quantityUnits" in expected
    && expected.amountCents === minor(basis.amount) && expected.quantityUnits === qtyUnits(basis.quantity);
}

export function adjustedPrice(product: Product, field: "price" | "cost", percent: number) {
  const factor = 10000 + minor(percent);
  const basis = field === "cost" && product.costBasis;
  // The percentage uses basis points (10,000) and quantities use thousandths.
  return (basis ? prorate(minor(basis.amount), factor, qtyUnits(basis.quantity) * 10)
    : prorate(minor(product[field]!), factor, 10000)) / 100;
}

export function editProduct(product: Product, patch: Partial<Product>, replaceCost = false): Product {
  const next = { ...product, ...patch };
  next.costBasis = !replaceCost && next.cost === product.cost ? product.costBasis : undefined;
  return next;
}

// Keep the original basis on the demo line so pending card returns survive JSON recovery.
type DemoLine = OrderItem & Pick<Product, "costBasis">;
export function snapshotBasis(source: Product | DemoLine) {
  return source.costBasis && { ...source.costBasis };
}

export function stockCostSnapshot(product: Product) {
  return { unitCostSnapshot: product.cost ?? null, costBasis: snapshotBasis(product), costRounded: !!product.costBasis };
}

export function receiptOrder(order: Order): Order {
  const items = order.items.map(({ unitCostSnapshot: _cost, costBasis: _basis, ...line }: DemoLine) => line);
  return { ...order, items };
}

export function lineCost(item: Pick<DemoLine, "unitCostSnapshot" | "costBasis">, units: number) {
  if (item.unitCostSnapshot == null) return null;
  const amount = minor(item.costBasis ? item.costBasis.amount : item.unitCostSnapshot);
  const quantity = item.costBasis ? qtyUnits(item.costBasis.quantity) : 1000;
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
  return { numerator: BigInt(amount) * BigInt(units), denominator: BigInt(quantity) };
}

function gcd(a: bigint, b: bigint): bigint {
  while (b) [a, b] = [b, a % b];
  return a;
}

// Add cents as fractions, sharing denominators across tickets. Round ties away from zero on void days too.
export function totalCost(costs: ReturnType<typeof lineCost>[]) {
  let numerator = 0n, denominator = 1n;
  for (const cost of costs) {
    if (!cost) return null;
    const common = gcd(denominator, cost.denominator);
    const scale = cost.denominator / common;
    numerator = numerator * scale + cost.numerator * (denominator / common);
    denominator *= scale;
  }
  const half = denominator / 2n;
  return Number((numerator + (numerator < 0n ? -half : half)) / denominator);
}

export function margin(rows: { amount: number; cost: ReturnType<typeof lineCost> }[]) {
  const cost = totalCost(rows.map(row => row.cost));
  return cost === null ? null : (rows.reduce((sum, row) => sum + row.amount, 0) - cost) / 100;
}
