import { useQuery } from "@tanstack/react-query";
import { Navigate, useSearchParams } from "react-router-dom";
import { QueryState } from "@/components/QueryState";
import { useRecordParam } from "@/hooks/useRecordParam";
import { AdminShell } from "./AdminShell";
import { CollectionStatement } from "./components/CollectionStatement";
import { Back } from "./components/Fields";
import { InvoiceDetails } from "./components/InvoiceDetails";
import { InvoiceList } from "./components/InvoiceList";
import { IssueInvoice } from "./components/IssueInvoice";
import { companiesQuery, invoiceQuery } from "./queries";
import { usePlatform } from "./usePlatform";

export default function AdminInvoicesPage() {
  const [params] = useSearchParams();
  const [invoice] = useRecordParam("invoice");
  return <AdminShell>
    {params.get("view") === "collections" && !invoice ? <CollectionStatement /> : <Invoices />}
  </AdminShell>;
}

function Invoices() {
  const { text } = usePlatform();
  const [params] = useSearchParams();
  const [company] = useRecordParam("tenant");
  const [id] = useRecordParam("invoice");
  const [create] = useRecordParam("new");
  const [replace] = useRecordParam("replace");
  const redirect = company && !id && !create && !replace;
  const companies = useQuery({ ...companiesQuery, enabled: !redirect });
  const record = useQuery({ ...invoiceQuery(id ?? replace ?? ""), enabled: !!(id || replace) });
  if (redirect) {
    const next = new URLSearchParams(params);
    next.set("tab", "invoices");
    return <Navigate replace to={"/admin/tenants?" + next} />;
  }
  if (!companies.data || ((id || replace) && !record.data)) {
    const origin = new URLSearchParams(params);
    origin.delete("invoice");
    return <>
      {params.get("view") === "collections" ? <Back to={"?" + origin}>{text("statement")}</Back>
        : (id || replace) && <Back to={company ? `/admin/tenants?tenant=${company}&tab=invoices` : "/admin/invoices"}>{text("invoices")}</Back>}
      <QueryState query={!companies.data ? companies : record} />
    </>;
  }
  if (record.data && id) {
    const tenant = companies.data.find(row => row.id === record.data.tenantId);
    return <InvoiceDetails key={id} row={record.data} tenant={tenant} fromCompany={company === tenant?.id}
      reload={record.refetch} refreshing={record.isFetching} error={record.isError} />;
  }
  if (create || replace) return <IssueInvoice key={replace ?? "new"} companies={companies.data} original={replace ? record.data : undefined} />;
  return <InvoiceList companies={companies.data} />;
}
