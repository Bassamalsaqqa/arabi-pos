import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/components/QueryState";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { SettingsSection } from "./SettingsSection";

export function StaffSettings() {
  const { t } = useI18n();
  const staff = useQuery({ queryKey: ["staff", "pin-users"], queryFn: api.staffAccess.listPinUsers, staleTime: 0 });
  const managers = staff.data?.filter(person => person.role === "owner" || person.role === "manager");
  return <SettingsSection title={t("settings.teamTitle")} description={t("settings.teamHint")}>
    {staff.isSuccess ? <div className="mb-4 max-w-2xl">
      <p className="font-medium">{t(managers?.length ? "settings.pinReady" : "approval.none")}</p>
      <ul className="mt-2 divide-y">
        {managers?.map(person => <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <span><bdi>{person.name}</bdi> · <bdi className="text-muted-foreground">{person.username}</bdi></span>
          <span>{t(`users.role.${person.role}`)}</span>
        </li>)}
      </ul>
    </div> : <QueryState query={staff} />}
    <Button className="h-auto min-h-11 whitespace-normal" asChild><Link to="/users"><Users />{t("settings.manageStaff")}</Link></Button>
  </SettingsSection>;
}
