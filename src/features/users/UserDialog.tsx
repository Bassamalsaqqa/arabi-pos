import { useState } from "react";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { MemberChange, User, UserRole } from "@/types";
import { catalogName } from "@/utils/catalog";
import { roleReason } from "@/utils/roleReason";
import { toWesternDigits } from "@/utils/numbers";
import { createClientId } from "@/utils/runtime";
import { memberChanges, ROLES, staffError } from "./staff";

export function UserDialog({ person, onClose, onSaved }: {
  person?: User; onClose: () => void; onSaved: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const { user, tenant, selectedStore } = useAuth();
  const [key] = useState(createClientId);
  const [name, setName] = useState(person?.name ?? "");
  const [username, setUsername] = useState(person?.username ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>(person?.role ?? "cashier");
  const [active, setActive] = useState(person?.active ?? true);
  const [pin, setPin] = useState("");
  const [removePin, setRemovePin] = useState(false);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const invalidPin = !removePin && !!pin && !/^\d{4,6}$/.test(pin);
  const locked = person?.canManageAccount === false;
  const profile = { name: name.trim(), username: username.trim(), role, active };
  const patch: MemberChange = person ? memberChanges(person, profile, removePin ? null : pin || undefined) : {};
  const changingRole = !!patch.role;
  const scopeMatches = !!tenant && !!selectedStore && !!person && person.tenantId === tenant.id && person.storeId === selectedStore.id;
  const explanation = roleReason(reason);
  if (changingRole) patch.reason = explanation;
  const needsReview = person ? changingRole || patch.active !== undefined || removePin : role === "owner";
  const save = useDocumentSave(() => person ? api.store.updateUser(person.id, patch, key) :
    api.store.createUser({ ...profile, password, pin: pin || undefined }, key), value => onSaved(value.id));
  const passwordError = save.error instanceof ApiError && save.error.fields?.password?.[0];
  const reasonError = changingRole && review && staffError(save.error) === "team.roleReasonHint";
  const minimum = passwordError ? Number(passwordError.match(/\d+/)?.[0] ?? 6) : 6;
  const shortPassword = password.length > 0 && password.length < minimum;
  const valid = !!profile.name && !!profile.username && !invalidPin
    && (!review || !changingRole || (scopeMatches && !!explanation))
    && (person ? !!Object.keys(patch).length : password.length >= minimum);
  const submit = () => {
    if (!valid || save.isPending) return;
    if (needsReview && !review) setReview(true);
    else save.mutate();
  };
  const access = role === "owner" ? "team.privileged" : role === "manager" ? "team.manager" : "team.cashier";
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent aria-busy={save.isPending}>
      <DialogHeader>
        <DialogTitle>{t(review ? "team.review" : person ? "users.edit" : "users.add")}</DialogTitle>
        {review ? <DialogDescription className="[overflow-wrap:anywhere]">
          {changingRole && person && (patch.name || patch.username) && <span className="block">
            <bdi>{person.name}</bdi> · <bdi>{person.username}</bdi>
          </span>}
          <bdi>{profile.name}</bdi> · <bdi>{profile.username}</bdi>
        </DialogDescription> : person && (person.branchCount ?? 0) > 1
          ? <DialogDescription>{t("team.account", { n: person.branchCount! })} {locked && t("team.limited")}</DialogDescription>
          : !person && <DialogDescription>{t("team.signIn")}</DialogDescription>}
      </DialogHeader>
      {review ? <div className="grid gap-4">
        {changingRole && (scopeMatches ? <div className="[overflow-wrap:anywhere]">
          <p>{t("team.company")} · <bdi>{catalogName(tenant, locale)}</bdi></p>
          <p>{t("team.branch")} · <bdi>{catalogName(selectedStore, locale)}</bdi></p>
        </div> : <p role="alert" className="text-destructive">{t("team.roleScope")}</p>)}
        {(!person || patch.role) && <div className="space-y-2 rounded-lg bg-muted p-4">
          <span className="font-semibold">{person ? t("team.roleChange", { previous: t(`users.role.${person.role}`), next: t(`users.role.${role}`) }) : t("users.role.owner")}</span>
          <p>{t(access)}</p>
          {person && active && <p>{t("team.roleNotice")}</p>}
        </div>}
        {patch.active !== undefined && <p>{t(active ? "team.enableNotice" : "team.disableNotice")}</p>}
        {removePin && <p>{t("team.pinNotice")}</p>}
        {changingRole && scopeMatches && <div className="grid min-w-0 gap-1.5">
          <label htmlFor="role-reason">{t("team.roleReason")}</label>
          <Input id="role-reason" dir="auto" autoFocus required maxLength={500} disabled={save.locked}
            value={reason} autoComplete="off" aria-describedby="role-reason-hint" aria-invalid={reasonError || (!!reason && !explanation)}
            onChange={e => { setReason(e.target.value); if (save.error) save.reset(); }} />
          <p id="role-reason-hint" role={reasonError ? "alert" : undefined}
            className={reasonError || (reason && !explanation) ? "text-destructive" : "text-muted-foreground"}>
            {t("team.roleReasonHint")}
          </p>
        </div>}
      </div> : <fieldset disabled={save.locked} className="grid min-w-0 gap-4">
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5">{t("common.name")}
            <Input autoFocus required disabled={locked} dir="auto" value={name} autoComplete="off" maxLength={120} onChange={e => setName(e.target.value)} />
          </label>
          <label className="grid min-w-0 gap-1.5">{t("login.username")}
            <Input required disabled={locked} value={username} maxLength={80} autoComplete="off" autoCapitalize="none" spellCheck={false}
              dir="auto" onChange={e => setUsername(e.target.value)} />
          </label>
        </div>
        {!person && <div className="grid min-w-0 gap-1.5">
          <label htmlFor="member-password">{t("login.password")}</label>
          <Input id="member-password" type="password" required dir="ltr" minLength={minimum} autoComplete="new-password" maxLength={255}
            aria-invalid={shortPassword} aria-describedby={shortPassword ? "member-password-hint" : undefined}
            value={password} onChange={e => setPassword(e.target.value)} />
          {shortPassword && <p id="member-password-hint" role={passwordError ? "alert" : "status"} className="text-destructive">{t("team.passwordLength", { n: minimum })}</p>}
        </div>}
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="grid min-w-0 content-start gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <label htmlFor="member-pin">{t("staff.pin")}</label>
              {!person?.pinConfigured && <span className="text-muted-foreground">{t("common.optional")}</span>}
            </div>
            <Input id="member-pin" type="password" inputMode="numeric" autoComplete="new-password" value={pin} dir="ltr"
              aria-invalid={invalidPin} aria-describedby={removePin ? undefined : "member-pin-hint"} disabled={removePin}
              onChange={e => setPin(toWesternDigits(e.target.value))} />
            {!removePin && <p id="member-pin-hint" role={invalidPin ? "alert" : undefined} className={invalidPin ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
              {t(person?.pinConfigured && !pin ? "staff.pinKeep" : "staff.pinLength")}
            </p>}
            {person?.pinConfigured && <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" className="size-5 accent-primary" checked={removePin} onChange={e => { setRemovePin(e.target.checked); setPin(""); }} />
              {t("team.pinRemove")}</label>}
          </div>
          <div className="grid min-w-0 content-start gap-1.5">
            <label htmlFor="member-role">{t("users.role")}</label>
            <NativeSelect id="member-role" aria-describedby="member-role-hint" value={role} onChange={e => { setRole(e.target.value as UserRole); setReason(""); }}>
              {ROLES.map(value => <option value={value} key={value}>{t(`users.role.${value}`)}</option>)}
            </NativeSelect>
            <p id="member-role-hint" className="text-sm text-muted-foreground">{t(access)}</p>
          </div>
        </div>
        <label className="flex min-h-11 items-center justify-between gap-2 cursor-pointer">
          {t("team.login")}
          <Switch checked={active} disabled={locked || (!!person && user?.id === person.id) || save.locked} onCheckedChange={setActive} />
        </label>
      </fieldset>}
      {save.error && !reasonError && !(passwordError && shortPassword && !review) && <p className="text-sm text-destructive" role="alert">{t(staffError(save.error), { n: minimum })}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={() => {
          if (review && !save.retryOnly) { setReview(false); save.reset(); } else onClose();
        }}>{t(review && !save.retryOnly ? "common.edit" : "common.cancel")}</Button>
        <Button disabled={save.isPending || !valid} variant={review && !active ? "destructive" : "default"} onClick={submit}>
          {t(save.isPending ? "common.loading" : review ? "common.confirm" : "common.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
