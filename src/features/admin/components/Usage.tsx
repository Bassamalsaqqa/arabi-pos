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
  return <section className="space-y-4 surface-panel p-4 sm:p-6">
    <h2 className="font-semibold">{text("usage")}</h2>
    <p className="text-sm text-muted-foreground">{text("advisory")}</p>
    <dl>
      {rows.map(([label, used, max]) => <Pair label={label} key={label}>
        <bdi dir="ltr" className="num">{used ?? "—"} / {max === null ? text("noLimit") : max ?? "—"}</bdi>
        {used != null && max != null && used > max && <span className="ms-2 text-sm text-warning">{text("above")}</span>}
      </Pair>)}
    </dl>
  </section>;
}
