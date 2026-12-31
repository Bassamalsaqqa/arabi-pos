import type { BasketCheck, Line, Menu } from "./basket";

export class MenuUnavailable extends Error {}

async function load<T extends Menu>(slug: string, options: RequestInit, check = false): Promise<T> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new MenuUnavailable();
  const response = await fetch("/api/v1/public/menu/" + encodeURIComponent(slug) + (check ? "/check" : ""), {
    credentials: "omit", cache: check ? "no-store" : "no-cache", ...options,
  });
  if (response.status === 404 || response.status === 403) throw new MenuUnavailable();
  if (!response.ok) throw new Error("Menu unavailable");
  const { data } = await response.json() as { data: T };
  if (data?.slug !== slug || !data.store?.currency || !Array.isArray(data.categories)
    || !data.serviceModes?.length || typeof data.simulation !== "boolean"
    || (data.simulation ? data.whatsappNumber !== null || !data.menuNote || !data.menuNoteAr
      : typeof data.whatsappNumber !== "string" || !data.whatsappNumber.trim())
    || typeof data.availability?.isOpen !== "boolean") throw new MenuUnavailable();
  return data;
}

export const menuApi = {
  get: (slug: string, signal: AbortSignal) => load<Menu>(slug, { signal }),
  check: async (slug: string, basket: Line[], signal: AbortSignal) => {
    const data = await load<BasketCheck>(slug, {
      method: "POST", signal, headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ lines: basket.map(({ product, quantity }) => ({ key: product.key, quantity })) }),
    }, true);
    if (!Array.isArray(data.unavailable)) throw new MenuUnavailable();
    return data;
  },
};
