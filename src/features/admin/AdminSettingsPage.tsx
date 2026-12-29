import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { api } from "@/services/api";
import type { PlatformPolicy } from "@/types/platform";
import { toWesternDigits } from "@/utils/numbers";
import { policyQuery } from "./queries";
import { AdminShell } from "./AdminShell";
import { failedField, usePlatform } from "./usePlatform";

export default function AdminSettingsPage() {
  const { text } = usePlatform();
  const policy = useQuery(policyQuery);
  const [revision, setRevision] = useState(0);
  return <AdminShell>
    <PageHeader divider={false} title={text("policy")} subtitle={text("policyDetails")} />
    {(!policy.data || policy.isError) && <QueryState query={policy} />}
    {policy.data && <PolicyForm key={revision} policy={policy.data} reload={async () => {
      if ((await policy.refetch()).isSuccess) setRevision(n => n + 1);
    }} />}
  </AdminShell>;
}

function PolicyForm({ policy, reload }: { policy: PlatformPolicy; reload: () => void }) {
  const { t, text, locale } = usePlatform();
  const [draft, setDraft] = useState<{ initial: PlatformPolicy; min: string; trial: string }>();
  const initial = draft?.initial ?? policy;
  const min = draft?.min ?? String(policy.minimumPasswordLength);
  const trial = draft?.trial ?? String(policy.trialDurationDays);
  const edit = (nextMin: string, nextTrial: string) => setDraft(
    nextMin === String(initial.minimumPasswordLength) && nextTrial === String(initial.trialDurationDays)
      ? undefined : { initial, min: nextMin, trial: nextTrial },
  );
  const network = useNetworkStatus();
  const client = useQueryClient();
  const valid = /^\d{1,2}$/.test(min) && +min >= 6 && +min <= 64 && /^\d{1,2}$/.test(trial) && +trial >= 1 && +trial <= 90;
  const changed = +min !== initial.minimumPasswordLength || +trial !== initial.trialDurationDays;
  const save = useMutation({
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      const saved = await api.admin.updateSecuritySettings({ minimumPasswordLength: +min, trialDurationDays: +trial, revision: initial.revision });
      if (saved.minimumPasswordLength !== +min || saved.trialDurationDays !== +trial) throw new Error("Settings changed");
      return saved;
    },
    onSuccess: data => {
      client.setQueryData(policyQuery.queryKey, data);
      setDraft(undefined);
      void client.invalidateQueries({ queryKey: ["admin"], refetchType: "none" });
    },
  });
  const stale = failedField(save.error) === "revision";
  const fields = [
    ["password-minimum", "passwordMin", "passwordHint", min, (value: string) => edit(value, trial), 6, 64, initial.minimumPasswordLength],
    ["trial-days", "trialDays", "trialHint", trial, (value: string) => edit(min, value), 1, 90, initial.trialDurationDays],
  ] as const;
  return <form className="max-w-2xl divide-y surface-panel" onSubmit={e => {
    e.preventDefault();
    if (changed && valid && !save.isPending && !stale) save.mutate();
  }}>
    {fields.map(([id, label, hint, value, setter, low, high]) => (
      <div key={id} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-4 p-4 sm:p-6">
        <div>
          <Label htmlFor={id} className="text-base">{text(label)}</Label>
          <p id={id + "-hint"} className="text-sm text-muted-foreground">{text(hint)}</p>
        </div>
        <Input id={id} value={value} dir="ltr" inputMode="numeric" required maxLength={3} autoComplete="off"
          aria-invalid={!/^\d{1,2}$/.test(value) || +value < low || +value > high} aria-describedby={id + "-hint"}
          className="num text-center font-semibold aria-[invalid=true]:border-destructive" disabled={save.isPending}
          onChange={e => setter(toWesternDigits(e.target.value))} />
      </div>
    ))}
    {changed && <div className="space-y-2 p-4 sm:p-6">
      <dl aria-live="polite" className="space-y-2">
        {fields.map(([id, label, , value, , low, high, previous]) => {
          if (value && +value === previous) return null;
          return <div key={id} className="flex flex-wrap items-baseline justify-between gap-2">
            <dt>{text(label)}</dt>
            <dd className="num font-bold">
              {+value >= low && +value <= high && value.length <= 2
                ? (locale === "ar" ? `من ${previous} إلى ${value}` : `From ${previous} to ${value}`)
                : <span className="text-destructive"><bdi>{low} – {high}</bdi></span>}
            </dd>
          </div>;
        })}
      </dl>
      <Button type="button" variant="outline" disabled={save.isPending || stale} onClick={() => { setDraft(undefined); save.reset(); }}>
        {locale === "ar" ? "استعادة القيم المحفوظة" : "Restore saved values"}
      </Button>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
      <Button type="submit" data-testid="save-policy" disabled={!changed || !valid || save.isPending || stale}>
        {t(save.isPending ? "common.loading" : "common.save")}
      </Button>
      {save.isError && <p role="alert" className="text-sm text-destructive">{text(stale ? "changed" : "noSave")}</p>}
      {stale && <Button type="button" variant="outline" onClick={reload}>{text("reload")}</Button>}
      {save.isSuccess && save.data.revision === policy.revision && !changed && <p role="status" className="flex items-center gap-2 text-sm font-medium text-primary"><Check />{text("policySaved")}</p>}
    </div>
  </form>;
}
