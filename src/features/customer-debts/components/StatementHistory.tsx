import type { ReactNode } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CustomerAccount, StatementRows, StatementSection } from "@/types";

interface Props<K extends StatementSection> {
  account: CustomerAccount;
  section: K;
  children: (row: StatementRows[K]) => ReactNode;
}

export function StatementHistory<K extends StatementSection>({ account, section, children }: Props<K>) {
  const { t } = useI18n();
  const { customer } = account;
  const cursor: string = account.nextCursors?.[section] ?? "";
  // The account owns the current balance, newest rows and available actions. Only fetch older rows on demand.
  const history = useInfiniteQuery({
    queryKey: ["customer-account", customer.id, "history", customer.storeId, section, cursor],
    enabled: false,
    retry: false,
    initialPageParam: cursor,
    queryFn: ({ pageParam }) => api.customerDebts.statementPage(customer.id, section, pageParam),
    getNextPageParam: last => last.nextCursor ?? undefined,
  });
  const more = history.data ? history.hasNextPage : !!cursor;
  const load = () => history.data ? history.fetchNextPage({ cancelRefetch: false }) : history.refetch({ cancelRefetch: false });
  const first = account[section] as StatementRows[K][];
  const rows = [...first];
  for (const page of history.data?.pages ?? []) rows.push(...page.rows);

  return (
    <>
      {more && <p className="pt-3 text-sm text-muted-foreground">{t("debts.partial")}</p>}
      <div role="list" className="divide-y">
        {rows.map(children)}
      </div>
      {cursor && <p role="status" className="py-2 text-center text-sm text-muted-foreground">
        {history.isFetching ? t("common.loading") : t("debts.shown", { count: rows.length })}
      </p>}
      {history.isError && <p role="alert" className="pb-2 text-center text-destructive">{t("common.loadError")}</p>}
      {more && <Button variant="outline" className="w-full whitespace-normal" disabled={history.isFetching}
        onClick={() => void load()}>{t(history.isError ? "common.retry" : "debts.older")}</Button>}
    </>
  );
}
