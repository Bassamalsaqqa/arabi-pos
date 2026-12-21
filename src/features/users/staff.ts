import type { TranslationKey } from "@/i18n/dictionaries";
import type { MemberChange, User, UserRole } from "@/types";
import { ApiError } from "@/services/http";

export const ROLES: UserRole[] = ["owner", "manager", "cashier"];

export const CAPABILITY_LABELS: Record<string, TranslationKey> = {
  "pos.sell": "users.perm.pos",
  "pos.discount": "users.perm.discounts",
  "pos.refund": "users.perm.refunds",
  "pos.void": "users.perm.void",
  "inventory.read": "users.perm.inventoryRead",
  "inventory.adjust": "users.perm.inventoryAdjust",
  "catalog.write": "users.perm.products",
  "expenses.write": "users.perm.expenses",
  "bills.pay": "users.perm.bills",
  "reports.read": "users.perm.reports",
  "users.manage": "users.perm.users",
  "settings.manage": "users.perm.settings",
};

export function memberChanges(member: User, next: Pick<User, "name" | "username" | "active" | "role">, pin?: string | null) {
  const patch: MemberChange = {};
  if (next.name !== member.name) patch.name = next.name;
  if (next.username !== member.username) patch.username = next.username;
  if (next.active !== member.active) patch.active = next.active;
  if (next.role !== member.role) patch.role = next.role;
  if (pin !== undefined) patch.pin = pin;
  return patch;
}

export function staffError(error: unknown): TranslationKey {
  if (error instanceof ApiError) {
    if (error.status === 403) return "team.limited";
    if (error.code === "last_owner_required") return "team.ownerRequired";
    if (error.fields?.reason) return "team.roleReasonHint";
    if (error.fields?.username) return "team.usernameTaken";
    if (error.fields?.code) return "team.registerTaken";
    if (error.fields?.pin) return "staff.pinLength";
    if (error.fields?.password) return "team.passwordLength";
    if (error.status >= 400 && error.status < 500) return "catalog.saveFailed";
  }
  if (error instanceof Error) {
    if (error.message === "Duplicate username") return "team.usernameTaken";
    if (error.message === "Last owner") return "team.ownerRequired";
    if (error.message === "Duplicate register") return "team.registerTaken";
  }
  return "catalog.noSave";
}
