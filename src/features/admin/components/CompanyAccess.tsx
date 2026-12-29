import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KeyRound, Lock, Unlock } from "lucide-react";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { runtimeConfig } from "@/config/env";
import { api } from "@/services/api";
import type { Tenant, User } from "@/types";
import type { CompanyDetails } from "@/types/platform";
import { policyQuery, useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { OwnerLogin } from "./CompanyHandoff";
import { Field, Password, SaveError } from "./Fields";

export function Access({ data, reload }: { data: CompanyDetails; reload: () => void }) {
  const { users, tenant, stores } = data;
  const { text, t, name } = usePlatform();
  const [selected, setSelected] = useState("");
  const [done, setDone] = useState("");
  const [inviting, setInviting] = useState("");
  const demo = runtimeConfig.apiMode === "mock";
  return <div className="platform-split">
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">{text("users")} · {users.length}</h2>
      <p className="text-sm text-muted-foreground">{text("ownerOnly")}</p>
      {demo && <p className="text-sm text-muted-foreground">{text("disabledDemo")}</p>}
      <ul className="divide-y surface-panel">
        {users.map(user => <li key={user.id} className="space-y-4 p-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold"><bdi>{user.name}</bdi>{!user.active && <span className="ms-2 text-sm text-destructive">{text("inactive")}</span>}</h3>
              <p className="text-sm text-muted-foreground"><bdi>{user.username}</bdi></p>
            </div>
            {!demo && user.active && !selected && Object.values(user.rolesByStore ?? {}).includes("owner") &&
              <Button variant="outline" onClick={() => { setSelected(user.id); setDone(""); }}><KeyRound />{text("reset")}</Button>}
          </div>
          <dl className="space-y-1 text-sm">
            {stores.map(store => {
              const role = user.rolesByStore?.[store.id];
              return role && <div key={store.id} className="flex flex-wrap justify-between gap-x-2">
                <dt><bdi>{name(store)}</bdi></dt><dd>{t(`users.role.${role}`)}</dd>
              </div>;
            })}
          </dl>
          {user.active && tenant.status !== "suspended" && Object.values(user.rolesByStore ?? {}).includes("owner") &&
            <>
              <Button variant="link" className="px-0" aria-expanded={inviting === user.id}
                onClick={() => setInviting(inviting === user.id ? "" : user.id)}>{text("ownerInvitation")}</Button>
              {inviting === user.id && <OwnerLogin tenant={tenant} username={user.username} />}
            </>}
          {selected === user.id && <Reset tenant={tenant} user={user} close={success => {
            setSelected("");
            if (success) setDone(user.id);
          }} />}
          {done === user.id && <p role="status" className="text-sm font-medium text-primary">{text("resetDone")}</p>}
        </li>)}
      </ul>
    </section>
    <LockAccount tenant={tenant} key={tenant.revision} reload={reload} />
  </div>;
}

function Reset({ tenant, user, close }: { tenant: Tenant; user: User; close: (success: boolean) => void }) {
  const { text, t, name } = usePlatform();
  const policy = useQuery(policyQuery);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const companyCode = code.trim().toLowerCase();
  const save = useAdminWrite(() => api.admin.resetOwner(tenant.id, user.id, { companyCode, password, reason }), () => close(true));
  const valid = policy.isSuccess && !policy.isFetching && password.trim().length >= policy.data.minimumPasswordLength
    && reason.trim() && companyCode && companyCode === tenant.companyCode;
  return <form className="space-y-4 border-t pt-4" onSubmit={e => {
    e.preventDefault();
    if ((save.interrupted || valid) && !save.isPending) save.mutate();
  }}>
    <h3 className="font-semibold">{text("reset")} · <bdi>{name(tenant)}</bdi></h3>
    <p className="text-sm">{text("resetHint")}</p>
    {!policy.isSuccess ? <QueryState query={policy} /> : <fieldset disabled={save.isPending || save.interrupted} className="grid min-w-0 gap-4">
      <Password value={password} update={setPassword} minimum={policy.data.minimumPasswordLength} />
      <Field id="confirmCompany" label={text("confirmCode")} required dir="ltr" autoCapitalize="none" hint={tenant.companyCode}
        value={code} onChange={e => setCode(e.target.value)} maxLength={80} />
      <Field id="resetReason" label={text("reason")} required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
    </fieldset>}
    <SaveError error={save.error} reload={failedField(save.error) === "password" ? () => void policy.refetch() : undefined} />
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={(!valid && !save.interrupted) || save.isPending} data-testid="confirm-reset">{save.interrupted ? t("common.retry") : text("resetButton")}</Button>
      <Button type="button" disabled={save.isPending} variant="outline" onClick={() => close(false)}>{t("common.cancel")}</Button>
    </div>
  </form>;
}

function LockAccount({ tenant, reload }: { tenant: Tenant; reload: () => void }) {
  const locked = tenant.status === "suspended";
  const { text, name, t } = usePlatform();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const save = useAdminWrite(() => api.admin.updateTenant(tenant.id, { status: locked ? "active" : "suspended", reason, revision: tenant.revision }),
    () => setOpen(false));
  const Icon = locked ? Unlock : Lock;
  const blocked = !locked && tenant.openShiftsCount !== 0;
  const stale = ["revision", "openShifts"].includes(failedField(save.error) ?? "");
  return <section data-testid="account-lock" className="space-y-4 surface-panel p-4 sm:p-6">
    <h2 className="font-semibold">{text(locked ? "locked" : "lock")} · <bdi>{name(tenant)}</bdi></h2>
    <p className="text-sm"><bdi dir="ltr">{tenant.companyCode}</bdi></p>
    <p className="text-sm">{text(locked ? "unlockWarning" : "lockWarning")}</p>
    {!locked && <p className="text-sm">{text("checkDevices")}</p>}
    {blocked && <p role="status" className="text-sm font-medium">{text("closeFirst")} · {tenant.openShiftsCount ?? "—"}</p>}
    <SaveError error={save.error} reload={stale ? () => { save.reset(); reload(); } : undefined} />
    {open ? <form className="space-y-4" onSubmit={e => {
      e.preventDefault();
      if (reason.trim() && !blocked && !save.isPending && !stale) save.mutate();
    }}>
      <Field id="lockReason" label={text("reason")} required disabled={save.isPending || save.interrupted} value={reason} maxLength={500}
        onChange={e => setReason(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={locked ? "default" : "destructive"} data-testid="confirm-lock"
          disabled={!reason.trim() || blocked || save.isPending || stale}>{text(locked ? "confirmUnlock" : "confirmLock")}</Button>
        <Button type="button" variant="outline" disabled={save.isPending} onClick={() => { save.reset(); setReason(""); setOpen(false); }}>
          {t("common.cancel")}
        </Button>
      </div>
    </form> : <Button variant="outline" onClick={() => setOpen(true)} disabled={blocked || save.isPending}>
      <Icon />{text(locked ? "unlock" : "lock")}
    </Button>}
    {blocked && <Button variant="ghost" onClick={reload}>{text("refresh")}</Button>}
  </section>;
}
