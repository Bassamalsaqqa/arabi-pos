import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router-dom";
import { QueryState } from "@/components/QueryState";
import { useRecordParam } from "@/hooks/useRecordParam";
import { AdminShell } from "./AdminShell";
import { Back } from "./components/Fields";
import { InvoiceDetails } from "./components/InvoiceDetails";
import { InvoiceList } from "./components/InvoiceList";
import { IssueInvoice } from "./components/IssueInvoice";
import { companiesQuery, invoiceQuery } from "./queries";
import { usePlatform } from "./usePlatform";

export default function AdminInvoicesPage() {
  return <AdminShell><Invoices /></AdminShell>;
}

function Invoices() {
  const { text } = usePlatform();
  const [company] = useRecordParam("tenant");
  const [id] = useRecordParam("invoice");
  const [create] = useRecordParam("new");
  const [replace] = useRecordParam("replace");
  const companies = useQuery(companiesQuery);
  const record = useQuery({ ...invoiceQuery(id ?? replace ?? ""), enabled: !!(id || replace) });
  if (!companies.data) return <QueryState query={companies} />;
  if ((id || replace) && !record.data) return <>
    <Back to="/admin/invoices">{text("invoices")}</Back>
    <QueryState query={record} />
  </>;
  if (record.data && id) {
    const tenant = companies.data.find(row => row.id === record.data.tenantId);
    return <InvoiceDetails key={id} row={record.data} tenant={tenant} fromCompany={company === tenant?.id}
      reload={record.refetch} refreshing={record.isFetching} error={record.isError} />;
  }
  if (create || replace) return <IssueInvoice key={replace ?? company} companies={companies.data} original={replace ? record.data : undefined} />;
  if (company) return <Navigate replace to={`/admin/tenants?tenant=${company}&tab=invoices`} />;
  return <InvoiceList companies={companies.data} />;
}
