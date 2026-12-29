export const routeAbilities = {
  "/pos": "pos.sell",
  "/orders": "pos.sell",
  "/categories": "catalog.write",
  "/products": "catalog.write",
  "/modifiers": "catalog.write",
  "/cash-sessions": "pos.sell",
  "/expenses": "expenses.write",
  "/supplier-bills": "bills.pay",
  "/customer-debts": "pos.sell",
  "/reports": "reports.read",
  "/settings": "settings.manage",
  "/stock-counts": "inventory.read",
  "/purchase-orders": "inventory.adjust",
  "/inventory-transfers": "inventory.adjust",
  "/users": "users.manage",
} as const;

export type AppAbility = (typeof routeAbilities)[keyof typeof routeAbilities];

export function hasAbility(abilities: readonly string[], required?: AppAbility): boolean {
  return !required || abilities.includes("*") || abilities.includes(required);
}

export function firstAllowedRoute(abilities: readonly string[]) {
  return (Object.keys(routeAbilities) as (keyof typeof routeAbilities)[])
    .find(path => hasAbility(abilities, routeAbilities[path])) ?? "/login";
}
