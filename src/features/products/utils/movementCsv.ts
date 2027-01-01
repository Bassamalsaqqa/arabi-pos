import type { StockMovement } from "@/types";
import { escapeCell } from "./catalogCsv";

export function movementCsv(rows: StockMovement[], currency: string, practice: boolean, more: boolean): string {
  const header = "scope,practice,storeId,productId,productName,productNameAr,movementId,createdAt,source,referenceId,reason,unit,delta,balanceAfter,currency,unitCost,basisAmount,basisQuantity,costStatus,actorId,actor,note";
  const lines = rows.map(row => {
    const cost = row.unitCostSnapshot;
    const basis = row.costBasis;
    const rounded = row.costRounded || !!basis;
    const status = cost == null ? "unknown" : basis ? "basis" : rounded ? "rounded" : "unit";
    return [
      more ? "loaded-only" : "all-pages", practice ? "practice-only" : "", escapeCell(row.storeId, true),
      escapeCell(row.productId, true), escapeCell(row.productName), escapeCell(row.productNameAr), escapeCell(row.id, true),
      escapeCell(row.createdAt), escapeCell(row.referenceType), escapeCell(row.referenceId, true), escapeCell(row.reason),
      escapeCell(row.unit), row.delta.toFixed(3), row.balanceAfter?.toFixed(3), escapeCell(currency),
      rounded ? "" : cost?.toFixed(2), basis?.amount.toFixed(2), basis?.quantity.toFixed(3), status,
      escapeCell(row.createdByUserId, true), escapeCell(row.createdByName), escapeCell(row.note),
    ].join(",");
  });
  return "\uFEFF" + [header, ...lines].join("\r\n");
}
