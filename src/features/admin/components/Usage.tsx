import type { PlanDefinition, Tenant } from "@/types";
import { usePlatform } from "../usePlatform";
import { Pair } from "./Fields";

export function Usage({ tenant, plan }: { tenant: Tenant; plan?: PlanDefinition }) {
  const { text, t } = usePlatform();
  const rows = [
    [text("branches"), tenant.storesCount, plan?.maxBranches],
    [text("activeUsers"), tenant.activeUsersCount, plan?.maxUsers],
    [t("products.title"), tenant.productsCount, plan?.maxProducts],
  ] as const;
  return <section className="space-y-2 rounded-xl border bg-card p-4 sm:p-5">
    <h2 className="font-semibold">{text("usage")}</h2>
    <dl className="divide-y">
      {rows.map(([label, used, max]) => <Pair label={label} key={label}>
        <bdi dir="ltr" className="num">{used ?? "—"} / {max === null ? text("noLimit") : max ?? "—"}</bdi>
        {used != null && max != null && used > max && <span className="ms-2 text-sm text-amber-800 dark:text-amber-300">{text("above")}</span>}
      </Pair>)}
    </dl>
    <p className="text-sm text-muted-foreground">{text("advisory")}</p>
  </section>;
}
