import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import type { Tenant } from "@/types";
import { usePlatform } from "../usePlatform";

export function PracticeBadge() {
  const { text } = usePlatform();
  return <span data-testid="practice-badge" className="inline-block rounded-md bg-amber-100 px-2 py-0.5 text-sm font-semibold text-amber-950">
    {text("practiceOnly")}
  </span>;
}

export function PracticeAction({ tenant }: { tenant: Tenant }) {
  const { text } = usePlatform();
  if (!tenant.isPractice) return null;
  return <Button asChild>
    {tenant.realTenantId
      ? <Link data-testid="real-shop-link" to={`/admin/tenants?tenant=${tenant.realTenantId}&tab=access`}>{text("realLink")}</Link>
      : <Link data-testid="start-real-shop" to={`/admin/tenants?new=1&practiceSourceId=${tenant.id}`}>{text("startReal")}</Link>}
  </Button>;
}

export function RetirementChecklist({ source }: { source: Tenant }) {
  const { text } = usePlatform();
  return <section className="space-y-2 surface-panel p-4 text-sm sm:p-6" data-testid="retirement-checklist">
    <h2 className="font-semibold">{text("retirePractice")} · <bdi dir="ltr">{source.companyCode}</bdi></h2>
    <ol className="list-decimal space-y-2 ps-5">
      <li>{text("checkReal")}</li>
      <li>{text("settlePractice")}</li>
    </ol>
    <Button variant="outline" asChild>
      <Link to={`/admin/tenants?tenant=${source.id}&tab=access`}>{text("practiceAccess")}</Link>
    </Button>
  </section>;
}
