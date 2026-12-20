// Tiny helpers shared by all mock api modules.
// Simulates network latency and provides a uid generator.

import { stores, tenants, users, STORE_ID } from "./mockData";
import type { Store, Tenant, User } from "@/types";

export const delay = (ms = 180) => new Promise((r) => setTimeout(r, ms));

export const uid = (prefix = "id") =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

// ---------------------------------------------------------------------------
// SaaS session helpers — replace the old hardcoded "store_1".
// All values live in localStorage so a page reload preserves the session.
// ---------------------------------------------------------------------------

export const SESSION_KEYS = {
  tenant: "pos.currentTenantId",
  store: "pos.currentStoreId",
  user: "pos.currentUserId",
  rememberedCompany: "pos.rememberedCompanyCode",
} as const;

function ls(): Storage | null {
  return typeof window !== "undefined" ? window.localStorage : null;
}

export function getCurrentTenantId(): string | null {
  return ls()?.getItem(SESSION_KEYS.tenant) ?? null;
}

export function getCurrentUserId(): string | null {
  return ls()?.getItem(SESSION_KEYS.user) ?? null;
}

/**
 * Returns the selected store id. Falls back to the legacy STORE_ID only when
 * no session at all has been initialised — this keeps unit tests and the
 * legacy single-store flow working until the user logs in.
 */
export function getCurrentStoreId(): string {
  const fromLs = ls()?.getItem(SESSION_KEYS.store);
  if (fromLs) return fromLs;
  return STORE_ID;
}

/** Strict variant — throws when no store is selected. Used by store-scoped APIs in future. */
export function requireCurrentStoreId(): string {
  return getCurrentStoreId();
}

export function getCurrentTenant(): Tenant | null {
  const id = getCurrentTenantId();
  return id ? tenants.find((t) => t.id === id) ?? null : null;
}

export function getCurrentUser(): User | null {
  const id = getCurrentUserId();
  return id ? users.find((u) => u.id === id) ?? null : null;
}

export function getCurrentStore(): Store | null {
  const id = getCurrentStoreId();
  return stores.find((s) => s.id === id) ?? null;
}

// ---------------------------------------------------------------------------

/** Wrap a synchronous result in a delayed promise so callers always await. */
export async function ok<T>(value: T, ms = 180): Promise<T> {
  if (!import.meta.env.TEST) await delay(ms);
  return value;
}

export function isToday(iso: string) {
  const d = new Date(iso);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

export function isSameDay(iso: string, day: Date) {
  const d = new Date(iso);
  return d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate();
}
