import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Register } from "@/types";
import { staffError } from "./staff";

export function RegisterDialog({ item, onClose, onSaved }: {
  item?: Register; onClose: () => void; onSaved: (id: string) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [active, setActive] = useState(item?.active ?? true);
  const [review, setReview] = useState(false);
  const values = { name: name.trim(), code: code.trim().toUpperCase() };
  const patch = {
    ...(item?.name !== values.name ? { name: values.name } : {}),
    ...(item?.code !== values.code ? { code: values.code } : {}),
    ...(item?.active !== active ? { active } : {}),
  };
  const save = useDocumentSave(() => item ? api.staffAccess.updateRegister(item.id, patch) :
    api.staffAccess.createRegister(values), value => onSaved(value.id));
  const disabled = save.isPending || !values.name || !values.code || !Object.keys(patch).length;
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent aria-busy={save.isPending}>
      <DialogHeader>
        <DialogTitle>{t(item ? "staff.editRegister" : "staff.addRegister")}</DialogTitle>
      </DialogHeader>
      {review ? <div className="space-y-2 rounded-lg bg-muted p-4 [overflow-wrap:anywhere]">
        <p className="font-semibold"><bdi>{name}</bdi> · <bdi>{values.code}</bdi></p>
        <p>{t("team.deviceNotice")}</p>
      </div> : <fieldset disabled={save.locked} className="grid min-w-0 gap-4">
        <label className="grid min-w-0 gap-1.5">{t("staff.registerName")}
          <Input autoFocus required value={name} maxLength={120} dir="auto" onChange={event => setName(event.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1.5">{t("staff.registerCode")}
          <Input dir="auto" required spellCheck={false} autoCapitalize="characters" value={code} maxLength={40} onChange={event => setCode(event.target.value)} />
        </label>
        {item && <label className="flex min-h-11 items-center justify-between gap-3 cursor-pointer">
          {t("team.registerActive")}<Switch checked={active} disabled={save.locked} onCheckedChange={setActive} />
        </label>}
      </fieldset>}
      {save.error && <p className="text-sm text-destructive" role="alert">{t(staffError(save.error))}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={() => {
          if (review && !save.retryOnly) { setReview(false); save.reset(); } else onClose();
        }}>{t(review && !save.retryOnly ? "common.edit" : "common.cancel")}</Button>
        <Button disabled={disabled} variant={review ? "destructive" : "default"} onClick={() => {
          if (!review && item?.active && !active) setReview(true); else save.mutate();
        }}>{t(save.isPending ? "common.loading" : review ? "common.confirm" : "common.save")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
