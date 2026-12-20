import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { AdminShell } from "./AdminShell";
import { Activity } from "./components/Activity";
import { companiesQuery } from "./queries";
import { usePlatform } from "./usePlatform";

export default function AdminAuditPage() {
  const { t, text } = usePlatform();
  const companies = useQuery(companiesQuery);
  return <AdminShell>
    <PageHeader title={t("admin.nav.audit")} subtitle={text("logNote")} divider={false} />
    {companies.isSuccess ? <Activity companies={companies.data} /> : <QueryState query={companies} />}
  </AdminShell>;
}
