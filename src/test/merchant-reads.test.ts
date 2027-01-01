import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { refreshMerchantReads } from "@/hooks/merchantReads";

function delayedRead() {
  let resolve!: (value: number) => void;
  const promise = new Promise<number>(done => { resolve = done; });
  return { promise, resolve };
}

it.each([
  ["products", "catalog", "shop"],
  ["report", "today"],
  ["reports", "range", "today", "today"],
  ["orders", "recent", "today"],
  ["reports", "exceptions", "today"],
])("replaces a pre-write first read for %s / %s even if the transport ignores cancellation", async (...queryKey) => {
  const client = new QueryClient();
  const old = delayedRead();
  const current = delayedRead();
  const read = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const observer = new QueryObserver(client, { queryKey, queryFn: read });
  const stop = observer.subscribe(() => {});
  client.setQueryData(["products", "pos"], 12);
  refreshMerchantReads(client);
  expect(read).toHaveBeenCalledTimes(2);
  expect(observer.getCurrentResult().isFetching).toBe(true);
  current.resolve(9);
  await current.promise;
  old.resolve(7);
  await old.promise;
  expect(client.getQueryData(queryKey)).toBe(9);
  expect(client.getQueryState(["products", "pos"])?.isInvalidated).toBe(false);
  stop();
  client.clear();
});
