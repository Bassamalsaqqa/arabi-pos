import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { api } from "@/services/api";
import type { PlatformAuditAction } from "@/types";
import { AdminShell } from "./AdminShell";
import { FilterBar } from "@/components/PageHeader";
import { StatusPill } from "@/components/StatusPill";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";

const ACTIONS: PlatformAuditAction[] = [
  "tenant.created","branch.created","tenant.suspended","tenant.activated",
  "plan.changed","subscription.extended","subscription.paused","subscription.resumed","subscription.cancelled",
  "invoice.created","invoice.paid","invoice.voided","impersonation.demo",
];

export default function AdminAuditPage() {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<"all" | PlatformAuditAction>("all");
  const { data: logs = [] } = useQuery({
    queryKey: ["admin", "audit", filter],
    queryFn: () => api.platform.listAuditLogs({ action: filter }),
  });
  const { data: tenants = [] } = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api.admin.listTenants() });
  const tenantById = useMemo(() => Object.fromEntries(tenants.map((tn) => [tn.id, tn])), [tenants]);

  return (
    <AdminShell>
      <div className="mb-5">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{t("admin.audit.title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">{t("admin.audit.subtitle")}</p>
      </div>

      <FilterBar>
        <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
          <SelectTrigger className="md:w-72"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("common.all")}</SelectItem>
            {ACTIONS.map((a) => <SelectItem key={a} value={a}>{t(`admin.audit.action.${a}` as TranslationKey)}</SelectItem>)}
          </SelectContent>
        </Select>
      </FilterBar>

      <div className="surface-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th className="text-start p-3">{t("admin.audit.action")}</th>
                <th className="text-start p-3">{t("admin.audit.target")}</th>
                <th className="text-start p-3">{t("admin.audit.message")}</th>
                <th className="text-end p-3">{t("admin.audit.when")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {logs.map((log) => {
                const targetName = log.targetType === "tenant" ? tenantById[log.targetId]?.name : null;
                return (
                  <tr key={log.id}>
                    <td className="p-3"><StatusPill tone="neutral">{t(`admin.audit.action.${log.action}` as TranslationKey)}</StatusPill></td>
                    <td className="p-3 text-xs">
                      <div>{log.targetType}</div>
                      <div className="text-muted-foreground">{targetName ?? log.targetId}</div>
                    </td>
                    <td className="p-3 text-sm">{log.message}</td>
                    <td className="p-3 text-end text-xs num">{formatDateTime(log.createdAt, locale)}</td>
                  </tr>
                );
              })}
              {logs.length === 0 && (
                <tr><td colSpan={4} className="p-10 text-center text-muted-foreground text-sm">{t("common.empty")}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AdminShell>
  );
}
