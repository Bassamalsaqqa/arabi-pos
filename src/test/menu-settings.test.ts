import { expect, it } from "vitest";
import { storeApi } from "@/services/api/store";
import { SESSION_KEYS } from "@/services/session";
import { validHours, validMenuSlug } from "@/utils/menuSettings";

it("accepts adjacent overnight hours and prevents overlaps across the week", () => {
  const fri = [{ open: "20:00", close: "02:00" }];
  expect(validHours({ fri, sat: [{ open: "01:59", close: "03:00" }] })).toBe(false);
  expect(validHours({ fri, sat: [{ open: "02:00", close: "03:00" }] })).toBe(true);
  expect(validHours({ fri, thu: [{ open: "17:00", close: "17:00" }] })).toBe(false);
  expect(validHours({ fri: [{ open: "24:00", close: "01:00" }] })).toBe(false);
  expect(validHours({ fri: Array(5).fill(fri[0]) })).toBe(false);
  expect(validHours({ sun: fri, mon: [{ open: "01:59", close: "02:00" }] })).toBe(false);
});

it("keeps mock links unique and immutable on publication and guards stale writes", async () => {
  localStorage.setItem(SESSION_KEYS.store, "store_1");
  const start = await storeApi.getOnlineMenu();
  expect(start.available).toBe(true);
  for (const slug of ["", "api", "pos", "admin", "a--b", "-test", "hello-", "long".repeat(16)]) {
    expect(validMenuSlug(slug)).toBe(false);
  }
  const input = { ...start, enabled: true, slug: "old-city", whatsappNumber: "+٩٧٠ ٥٩٩١٢٣٤٥٦" };
  const result = await storeApi.updateOnlineMenu(input);
  expect(result.whatsappNumber).toBe("970599123456");
  expect((await storeApi.updateOnlineMenu(input)).revision).toBe(result.revision);
  await expect(async () => storeApi.updateOnlineMenu({ ...input, enabled: false })).rejects.toThrow("revision");
  await expect(async () => storeApi.updateOnlineMenu({ ...result, slug: "new-city" })).rejects.toThrow("slug");
  const hidden = await storeApi.updateOnlineMenu({ ...result, enabled: false });
  expect(hidden.publishedAt).toBe(result.publishedAt);
  localStorage.setItem(SESSION_KEYS.store, "s_ak_market");
  expect((await storeApi.getOnlineMenu()).slug).toBe("");
  await expect(async () => storeApi.updateOnlineMenu(input)).rejects.toThrow("slug");
  localStorage.removeItem(SESSION_KEYS.store);
});
