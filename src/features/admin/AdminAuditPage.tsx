import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { api } from "@/services/api";
import type { PlatformAuditAction } from "@/types";
import { AdminShell } from "./AdminShell";
import { FilterBar } from "@/components/PageHeader";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { ScrollText } from "lucide-react";
import { AdminPageHeader, ActionGlyph, TenantAvatar } from "./components/AdminBits";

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
      <AdminPageHeader
        eyebrow={t("admin.nav.audit")}
        title={t("admin.audit.title")}
        subtitle={t("admin.audit.subtitle")}
        icon={<ScrollText className="h-6 w-6" />}
      />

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
        <ol className="relative">
          {logs.map((log, idx) => {
            const targetTenant = log.targetType === "tenant" ? tenantById[log.targetId] : null;
            return (
              <li key={log.id} className="flex items-start gap-4 px-4 sm:px-5 py-4 border-b last:border-b-0 hover:bg-muted/30 transition-colors relative">
                <div className="relative">
                  <ActionGlyph action={log.action} />
                  {idx < logs.length - 1 && (
                    <span className="absolute start-1/2 -translate-x-1/2 rtl:translate-x-1/2 top-9 bottom-[-1rem] w-px bg-border" aria-hidden />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold">{t(`admin.audit.action.${log.action}` as TranslationKey)}</span>
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground rounded-full bg-muted px-2 py-0.5">{log.targetType}</span>
                  </div>
                  <div className="text-sm mt-1">{log.message}</div>
                  {targetTenant && (
                    <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
                      <TenantAvatar name={targetTenant.name} size="sm" />
                      <span className="font-medium">{targetTenant.name}</span>
                      <span dir="ltr">· {targetTenant.companyCode}</span>
                    </div>
                  )}
                </div>
                <div className="text-[11px] text-muted-foreground num shrink-0 text-end">
                  {formatDateTime(log.createdAt, locale)}
                </div>
              </li>
            );
          })}
          {logs.length === 0 && (
            <li className="p-10 text-center text-muted-foreground text-sm">{t("common.empty")}</li>
          )}
        </ol>
      </div>
    </AdminShell>
  );
}
