import type { StoreOnlineMenu } from "@/types";

export const menuDays = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"] as const;
export const serviceModes = ["pickup", "delivery", "dine_in"] as const;
const reserved = new Set(["api", "admin", "login", "pos", "www", "menu", "assets", "health"]);

export function validMenuSlug(slug: string) {
  return slug.length >= 3 && slug.length <= 60 && !reserved.has(slug) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

function minutes(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

export function validHours(hours: StoreOnlineMenu["schedule"]) {
  const week = 7 * 1440;
  const ranges: [number, number][] = [];
  for (const [name, slots] of Object.entries(hours)) {
    const day = menuDays.findIndex(key => key === name);
    if (day === -1 || slots.length > 4) return false;
    for (const slot of slots) {
      const open = minutes(slot.open) + day * 1440;
      let end = minutes(slot.close) + day * 1440;
      if (!Number.isFinite(open + end) || open === end) return false;
      if (end < open) end += 1440;
      if (end > week) ranges.push([0, end - week]);
      ranges.push([open, Math.min(end, week)]);
    }
  }
  ranges.sort(([a], [b]) => a - b);
  return ranges.every(([start], index) => !index || start >= ranges[index - 1][1]);
}

export type PatchMenu = (patch: Partial<StoreOnlineMenu>) => void;
