import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDate } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Users, Plus, Info, Check } from "lucide-react";
import { toast } from "sonner";
import type { UserRole } from "@/types";

const ROLES: UserRole[] = ["owner", "manager", "cashier"];

const PERMS: Array<{ key: TranslationKey; allow: Record<UserRole, boolean> }> = [
  { key: "users.perm.pos",          allow: { owner: true,  manager: true,  cashier: true  } },
  { key: "users.perm.refunds",      allow: { owner: true,  manager: true,  cashier: false } },
  { key: "users.perm.void",         allow: { owner: true,  manager: true,  cashier: false } },
  { key: "users.perm.cashSessions", allow: { owner: true,  manager: true,  cashier: true  } },
  { key: "users.perm.products",     allow: { owner: true,  manager: true,  cashier: false } },
  { key: "users.perm.reports",      allow: { owner: true,  manager: true,  cashier: false } },
  { key: "users.perm.settings",     allow: { owner: true,  manager: false, cashier: false } },
];

export default function UsersPage() {
  const { t, locale } = useI18n();
  const { data: users = [] } = useQuery({ queryKey: ["users"], queryFn: () => api.store.listUsers() });

  const mockToast = (msg: string) => toast(msg, { description: t("common.demoOnly") });

  return (
    <PageContainer>
      <PageHeader
        title={t("users.title")}
        actions={<Button onClick={() => mockToast(t("users.add"))} className="bg-gradient-primary gap-2"><Plus className="h-4 w-4" />{t("users.add")}</Button>}
      />

      <div className="card-surface p-3 mb-4 flex items-start gap-2 text-sm border-info/30 bg-info/5">
        <Info className="h-4 w-4 text-info mt-0.5 shrink-0" />
        <span>{t("users.permissionNote")}</span>
      </div>

      <div className="card-surface overflow-hidden mb-6">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="text-start p-3">{t("common.name")}</th>
              <th className="text-start p-3">{t("login.username")}</th>
              <th className="text-start p-3">{t("users.role")}</th>
              <th className="text-start p-3">{t("common.status")}</th>
              <th className="text-start p-3 hidden sm:table-cell">{t("common.date")}</th>
              <th className="text-end p-3">{t("common.actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-muted/30">
                <td className="p-3">
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-full bg-primary-soft text-primary flex items-center justify-center"><Users className="h-4 w-4" /></div>
                    <div className="font-medium">{u.name}</div>
                  </div>
                </td>
                <td className="p-3 num" dir="ltr">{u.username}</td>
                <td className="p-3">{t(`users.role.${u.role}` as TranslationKey)}</td>
                <td className="p-3">
                  <span className={`text-xs font-semibold px-2 py-1 rounded-full ${u.active ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
                    {u.active ? t("common.active") : t("common.inactive")}
                  </span>
                </td>
                <td className="p-3 hidden sm:table-cell num text-muted-foreground">{formatDate(u.createdAt, locale)}</td>
                <td className="p-3 text-end whitespace-nowrap">
                  <Button size="sm" variant="ghost" onClick={() => mockToast(t("users.edit"))}>{t("common.edit")}</Button>
                  <Button size="sm" variant="ghost" className={u.active ? "text-destructive" : ""} onClick={() => mockToast(u.active ? t("users.deactivate") : t("users.activate"))}>
                    {u.active ? t("users.deactivate") : t("users.activate")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="px-4 py-3 border-b font-semibold">{t("users.permissionsMatrix")}</div>
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="text-start p-3">—</th>
              {ROLES.map((r) => <th key={r} className="text-center p-3">{t(`users.role.${r}` as TranslationKey)}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {PERMS.map((row) => (
              <tr key={row.key}>
                <td className="p-3 font-medium">{t(row.key)}</td>
                {ROLES.map((r) => (
                  <td key={r} className="p-3 text-center">
                    {row.allow[r] ? <Check className="inline h-4 w-4 text-success" /> : <span className="text-muted-foreground">—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PageContainer>
  );
}
