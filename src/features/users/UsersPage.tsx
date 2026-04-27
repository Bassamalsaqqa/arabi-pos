import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDate } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Users } from "lucide-react";

export default function UsersPage() {
  const { t, locale } = useI18n();
  const { data: users = [] } = useQuery({ queryKey: ["users"], queryFn: () => api.store.listUsers() });

  return (
    <PageContainer>
      <PageHeader title={t("users.title")} subtitle={t("users.comingSoon")} />
      <div className="card-surface overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="text-start p-3">{t("common.name")}</th>
              <th className="text-start p-3">{t("login.username")}</th>
              <th className="text-start p-3">{t("common.status")}</th>
              <th className="text-start p-3 hidden sm:table-cell">{t("common.date")}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-muted/30">
                <td className="p-3">
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-full bg-primary-soft text-primary flex items-center justify-center"><Users className="h-4 w-4" /></div>
                    <div>
                      <div className="font-medium">{u.name}</div>
                      <div className="text-xs text-muted-foreground">{t(`users.role.${u.role}` as TranslationKey)}</div>
                    </div>
                  </div>
                </td>
                <td className="p-3 num">{u.username}</td>
                <td className="p-3">
                  <span className={`text-xs font-semibold px-2 py-1 rounded-full ${u.active ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
                    {u.active ? t("common.active") : t("common.inactive")}
                  </span>
                </td>
                <td className="p-3 hidden sm:table-cell num text-muted-foreground">{formatDate(u.createdAt, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PageContainer>
  );
}
