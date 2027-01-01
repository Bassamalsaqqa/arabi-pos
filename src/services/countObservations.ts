import { runtimeConfig } from "@/config/env";
import type { CountObservationLine } from "@/types";
import { fitsUnit } from "@/utils/numbers";
import { authTokens } from "./authTokens";
import { documentScope } from "./preferences";
import { SESSION_KEYS } from "./session";

export const observationLimit = 50;

// A fresh login can have the same actor, branch and register as the old one.
export function countSession() {
  const scope = documentScope();
  const token = authTokens.get("merchant");
  const mockKeys = runtimeConfig.apiMode === "mock" ? [SESSION_KEYS.tenant, SESSION_KEYS.store, SESSION_KEYS.user] : [];
  const identity = mockKeys.map(key => localStorage.getItem(key));
  return () => scope === documentScope() && token === authTokens.get("merchant") &&
    mockKeys.every((key, index) => identity[index] === localStorage.getItem(key));
}

export function observationLines(lines: CountObservationLine[]) {
  if (!Array.isArray(lines) || !lines.length || lines.length > observationLimit ||
    new Set(lines.map(line => line.itemId)).size !== lines.length) throw new Error("Invalid count batch");
  return lines.map(({ itemId, input }) => {
    const { reviewVersion, revision, stockVersion, scannedCodes, countedQuantity } = input;
    if (typeof itemId !== "string" || !itemId.trim() || !Number.isSafeInteger(revision) || revision < 0 ||
      (reviewVersion !== undefined && (!Number.isSafeInteger(reviewVersion) || reviewVersion < 0)) ||
      !Number.isSafeInteger(stockVersion) || stockVersion < 0 || !fitsUnit(countedQuantity, "kg") || countedQuantity < 0 ||
      (scannedCodes !== undefined && (!Array.isArray(scannedCodes) || scannedCodes.length > 2 ||
        scannedCodes.some(code => typeof code !== "string" || !code.trim() || code.length > 120)))) {
      throw new Error("Invalid count observation");
    }
    // Keep the original worksheet's property order for pending single-line fingerprints.
    return { itemId, input: { revision, stockVersion, scannedCodes: scannedCodes?.slice(), countedQuantity, reviewVersion } };
  });
}
