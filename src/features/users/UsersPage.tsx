import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, Search, X } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { searchKey } from "@/utils/searchKey";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Register, RoleCapabilities, User } from "@/types";
import { catalogName } from "@/utils/catalog";
import { RegisterDialog } from "./RegisterDialog";
import { CAPABILITY_LABELS, ROLES } from "./staff";
import { UserDialog } from "./UserDialog";

const sections = ["people", "devices", "roles"] as const;

export default function UsersPage() {
  const { t, locale } = useI18n();
  const { user, register, refreshSession } = useAuth();
  const { store } = useStore();
  const qc = useQueryClient();
  const [section, setSection] = useState<(typeof sections)[number]>("people");
  const [lastSaved, setLastSaved] = useState<string>();
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [member, setMember] = useState<User | "new">();
  const [device, setDevice] = useState<Register | "new">();
  const people = useQuery({ queryKey: ["users"], queryFn: api.store.listUsers, enabled: section === "people" });
  const devices = useQuery({ queryKey: ["registers"], queryFn: api.staffAccess.listRegisters, enabled: section === "devices" });
  const roles = useQuery({ queryKey: ["role-capabilities"], queryFn: api.store.getRoleCapabilities, enabled: section === "roles" });
  const current = { people, devices, roles }[section];
  const needle = searchKey(search);
  const filtered = (people.data ?? []).filter(person => !needle || searchKey(person.name + " " + person.username).includes(needle));
  const saved = (id: string) => {
    const personal = member ? id === user?.id : id === register?.id;
    for (const key of member ? ["users", "staff"] : ["registers"]) void qc.invalidateQueries({ queryKey: [key] });
    setMember(undefined);
    setDevice(undefined);
    if (personal) void refreshSession().catch(() => undefined);
    setLastSaved(id);
  };
  return <PageContainer>
    <PageHeader title={t("users.title")} divider={false} subtitle={<>{store && <bdi>{catalogName(store, locale)}</bdi>}
        <span role="status" className="ms-2 text-primary">{lastSaved && t("team.saved")}</span></>}
      actions={section !== "roles" && <Button onClick={() => { setLastSaved(undefined); if (section === "devices") setDevice("new"); else setMember("new"); }}>
        <Plus />{t(section === "people" ? "users.add" : "staff.addRegister")}</Button>} />
    <nav aria-label={t("users.title")} className="mb-4 flex flex-wrap gap-2 sm:mb-6">
      {sections.map(key => <button type="button" key={key} aria-pressed={section === key}
        className="min-h-11 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-primary-soft aria-pressed:font-semibold aria-pressed:text-primary sm:text-base"
        onClick={() => { setSection(key); setLastSaved(undefined); }}>
        {t(key === "devices" ? "staff.registers" : `team.${key}`)}
      </button>)}
    </nav>
    {current.isPending || current.isError ? <QueryState query={current} /> : <>
      {section === "people" && <section aria-label={t("team.people")}>
        {(search || (people.data?.length ?? 0) > 6) && <div className="relative mb-4 max-w-md">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-3 hidden size-5 text-muted-foreground sm:block" />
          <Input ref={searchInput} type="search" autoComplete="off" aria-label={t("team.search")} placeholder={t("team.search")}
            className="placeholder:text-sm sm:ps-10 [&::-webkit-search-cancel-button]:hidden [&:not(:placeholder-shown)]:pe-12"
            value={search} onChange={e => setSearch(e.target.value)} />
          {search && <Button type="button" variant="ghost" size="icon" className="absolute end-0 top-0"
            aria-label={locale === "ar" ? "مسح البحث" : "Clear search"}
            onClick={() => { setSearch(""); searchInput.current?.focus(); }}>
            <X aria-hidden />
          </Button>}
        </div>}
        <ul className="surface-panel divide-y">
          {filtered.map(person => <li key={person.id}>
            <button type="button" className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 p-4 text-start hover:bg-muted/60 sm:grid-cols-[minmax(0,2fr)_minmax(6rem,1fr)_minmax(8rem,1fr)_auto] sm:px-6"
              onClick={() => { setLastSaved(undefined); setMember(person); }}>
              <span className="sr-only">{t("users.edit")}</span>
              <span className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
                <span className="flex flex-wrap items-center gap-2 font-semibold"><bdi>{person.name}</bdi>
                  {person.id === user?.id && <StatusPill tone="primary">{t("team.current")}</StatusPill>}
                  {!person.active && <StatusPill tone="neutral">{t("common.inactive")}</StatusPill>}
                </span>
                <span className="block text-sm text-muted-foreground"><bdi>{person.username}</bdi></span>
              </span>
              <span className="col-start-1 flex flex-wrap items-center gap-2 text-sm sm:col-start-auto">{t(`users.role.${person.role}`)}
                <span className="text-muted-foreground sm:hidden">· {t(person.pinConfigured ? "team.hasPin" : "team.noPin")}</span>
              </span>
              <span className="hidden text-sm text-muted-foreground sm:block">{t(person.pinConfigured ? "team.hasPin" : "team.noPin")}</span>
              <EditAction />
            </button>
          </li>)}
          {!filtered.length && <li className="p-4 text-center text-muted-foreground sm:p-6"><span role="status">{t("team.none")}</span></li>}
        </ul>
      </section>}
      {section === "devices" && <ul className="surface-panel divide-y">
        {devices.data?.map(item => <li key={item.id}>
          <button type="button" className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 p-4 text-start hover:bg-muted/60 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:px-6"
            onClick={() => { setLastSaved(undefined); setDevice(item); }}>
            <span className="sr-only">{t("staff.editRegister")}</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="block font-semibold"><bdi>{item.name}</bdi></span>
              <bdi className="text-sm text-muted-foreground">{item.code}</bdi>
            </span>
            <span className="col-start-1 flex flex-wrap gap-2 sm:col-start-auto">
              {register?.id === item.id && <StatusPill tone="primary">{t("team.here")}</StatusPill>}
              <StatusPill tone={item.active ? "success" : "neutral"}>{t(item.active ? "common.active" : "common.inactive")}</StatusPill>
            </span>
            <EditAction />
          </button>
        </li>)}
        {!devices.data?.length && <li className="p-4 text-sm text-muted-foreground sm:p-6">{t("team.devicesEmpty")}</li>}
      </ul>}
      {section === "roles" && roles.data && <Permissions roles={roles.data} />}
    </>}
    {member && <UserDialog person={member === "new" ? undefined : member} onClose={() => setMember(undefined)} onSaved={saved} />}
    {device && <RegisterDialog item={device === "new" ? undefined : device} onClose={() => setDevice(undefined)} onSaved={saved} />}
  </PageContainer>;
}

function EditAction() {
  const { t } = useI18n();
  return <span aria-hidden className="col-start-2 row-start-1 flex items-center gap-2 text-sm font-medium text-primary sm:col-start-auto sm:row-start-auto">
    <Pencil className="size-4" /><span className="hidden sm:inline">{t("common.edit")}</span>
  </span>;
}

function Permissions({ roles }: { roles: RoleCapabilities }) {
  const { t } = useI18n();
  return <div className="surface-panel overflow-hidden">
    <table className="w-full table-fixed text-sm sm:text-base">
      <caption className="sr-only">{t("team.roles")}</caption>
      <thead className="bg-muted/50"><tr>
        <th className="w-[37%] px-2 py-3 text-start [overflow-wrap:anywhere] sm:px-6" scope="col">{t("team.roles")}</th>
        {ROLES.map(role => <th scope="col" key={role} className="py-3 font-semibold [overflow-wrap:anywhere]">{t(`users.role.${role}`)}</th>)}
      </tr></thead>
      <tbody className="divide-y">{Object.entries(CAPABILITY_LABELS).map(([ability, label]) =>
        <tr key={ability}>
          <th scope="row" className="px-2 py-3 text-start font-medium [overflow-wrap:anywhere] sm:px-6">{t(label)}</th>
          {ROLES.map(role => <td key={role} className="text-center">
            {roles[role].includes(ability) ? <><Check aria-hidden className="inline size-5 text-primary" /><span className="sr-only">{t("common.active")}</span></>
              : <><span aria-hidden className="text-muted-foreground">—</span><span className="sr-only">{t("team.noPermission")}</span></>}
          </td>)}
        </tr>)}</tbody>
    </table>
  </div>;
}
