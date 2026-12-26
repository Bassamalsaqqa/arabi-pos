import { expect, it } from "vitest";
import { reportsApi } from "@/services/api/reports";
import type { remoteReportsApi } from "@/services/api/reports.remote";
import { storeApi } from "@/services/api/store";

it("keeps Ask unavailable in demo stores even for supported sales questions", async () => {
  expect((await storeApi.getCurrentStore()).questionsAvailable).not.toBe(true);
  expect((await storeApi.getStoreSettings()).questionsAvailable).not.toBe(true);
  const ask: typeof remoteReportsApi.ask = reportsApi.ask;
  await expect(ask("شو إجمالي مبيعات اليوم؟", "ar", new AbortController().signal)).rejects.toThrow("connected branch");
  await expect(ask("Gross sales today?", "en", new AbortController().signal)).rejects.toThrow("connected branch");
});
