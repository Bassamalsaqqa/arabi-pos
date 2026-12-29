import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pause, Send } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { QueryState } from "@/components/QueryState";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { StoreOnlineMenu } from "@/types";
import { toWesternDigits } from "@/utils/digits";
import { phoneDigits, validMenuPhone } from "@/utils/menuContact";
import { serviceModes, validHours, validMenuSlug, type PatchMenu } from "@/utils/menuSettings";
import { MenuDesign, MenuPreview } from "./MenuDesign";
import { MenuHours } from "./MenuHours";
import { MenuShare } from "./MenuShare";
import { Choice, Field, SettingToggle } from "./SettingsControls";
import { SettingsSection } from "./SettingsSection";

type Intent = "save" | "publish" | "update" | "pause";
type TrackChanges = { onDirty: (dirty: boolean) => void };
const key = (id: string) => ["settings", "online-menu", id];

export function OnlineMenuSettings({ onDirty }: TrackChanges) {
  const { t, locale } = useI18n();
  const practice = useAuth().tenant?.isPractice === true;
  const { store } = useStore();
  const query = useQuery({
    queryKey: key(store!.id), queryFn: api.store.getOnlineMenu, retry: false, staleTime: 0, gcTime: 0,
    enabled: !practice, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  if (practice) return <SettingsSection title={t("settings.menu")}>
    <p>{locale === "ar" ? "لا يمكن نشر القائمة أو مشاركتها في المتجر التجريبي." : "Menu publishing and sharing are off in practice shops."}</p>
  </SettingsSection>;
  if (!query.isSuccess) return <QueryState query={query} />;
  if (!query.data.available) return <SettingsSection title={t("settings.menu")}>
    <p>{t("menu.unavailable")}</p>
  </SettingsSection>;
  return <Editor initial={query.data} storeId={store!.id} onDirty={onDirty} />;
}

function errorText(error: Error | null) {
  if (!error) return null;
  const fields = error instanceof ApiError && error.fields ? error.fields : {};
  const problem = (name: string) => error.message === name || !!fields[name];
  if (problem("revision")) return "menu.stale";
  if (problem("slug")) return "menu.duplicate";
  if (problem("schedule")) return "menu.overlap";
  if (problem("serviceModes")) return "menu.needMode";
  if (problem("whatsappNumber")) return "menu.needPhone";
  if (problem("unavailable") || error instanceof ApiError && error.status === 403) return "menu.unavailable";
  return "menu.error";
}

function Editor({ initial, onDirty, storeId }: TrackChanges & { initial: StoreOnlineMenu; storeId: string }) {
  const { t } = useI18n();
  const cache = useQueryClient();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [confirm, setConfirm] = useState<"publish" | "pause">();
  const dirty = saved !== draft && JSON.stringify(draft) !== JSON.stringify(saved);
  const changed = (value: StoreOnlineMenu, action?: Intent) => {
    setSaved(value);
    // Suspending a live link must never publish or erase unfinished edits.
    setDraft(action === "pause" && dirty ? { ...draft, enabled: false, revision: value.revision } : value);
    cache.setQueryData(key(storeId), value);
  };
  const save = useMutation({
    mutationFn: (action: Intent) => {
      const next = action === "pause" ? saved : draft;
      return api.store.updateOnlineMenu({ ...next, whatsappNumber: phoneDigits(next.whatsappNumber ?? ""),
        enabled: action === "update" || action === "publish" });
    },
    onSuccess: (value, action) => {
      changed(value, action);
      toast.success(t(action === "save" ? "menu.saved" : action === "pause" ? "menu.paused" :
        action === "update" ? "menu.updated" : "menu.published"));
    },
  });
  const reload = useMutation({
    mutationFn: api.store.getOnlineMenu,
    onSuccess: value => {
      if (!value.available) {
        if (!dirty) changed(value);
        return;
      }
      if (dirty && value.revision === saved.revision) setSaved(value);
      else changed(value);
      save.reset();
    },
  });
  const busy = save.isPending || reload.isPending;
  const issue = errorText(save.error);
  const unavailable = issue === "menu.unavailable" || reload.data?.available === false;
  const stale = issue === "menu.stale" || unavailable;
  const number = phoneDigits(draft.whatsappNumber ?? "");
  const phoneOK = validMenuPhone(number);
  const draftIssue = !validMenuSlug(draft.slug) ? "menu.needSlug"
    : number && !phoneOK ? "menu.needPhone" : !validHours(draft.schedule) ? "menu.overlap" : null;
  const publishIssue = draftIssue ?? (!phoneOK ? "menu.needPhone" : !draft.serviceModes.length ? "menu.needMode" : null);
  const error = reload.isError ? "menu.error" : unavailable ? "menu.unavailable" : issue ?? (dirty ? draftIssue : null);
  const publishHint = !error && draft.slug && publishIssue;
  const patch: PatchMenu = value => {
    if (busy) return;
    if (!stale) save.reset();
    setDraft(current => ({ ...current, ...value }));
  };

  useEffect(() => onDirty(dirty || busy), [busy, dirty, onDirty]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const keep = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", keep);
    return () => window.removeEventListener("beforeunload", keep);
  }, [dirty, busy]);

  const pausing = confirm === "pause";
  return <div className="min-w-0 space-y-4">
    <div className="grid min-w-0 items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <fieldset disabled={busy || unavailable} className="min-w-0 space-y-4 sm:space-y-6 [&_:focus]:scroll-mb-40">
        <SettingsSection title={t("settings.menu")} description={t("menu.about")}
          actions={!stale && <span className="text-sm font-medium">{t(saved.enabled ? "menu.statusLive" :
            saved.publishedAt ? "menu.statusPaused" : "menu.statusDraft")}</span>}>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Field label={t("menu.slug")} hint={t(saved.publishedAt ? "menu.fixed" : "menu.slugHint")}>{id =>
              <Input id={id} dir="ltr" aria-describedby={id + "-hint"} aria-invalid={error === "menu.needSlug" || error === "menu.duplicate"}
                disabled={!!saved.publishedAt} value={draft.slug} maxLength={60} autoCapitalize="none"
                spellCheck={false} placeholder="my-shop" onChange={e => patch({ slug: toWesternDigits(e.target.value).toLowerCase().trim() })} />
            }</Field>
            <Field label={t("menu.phone")} hint={t("menu.phoneHint")}>{id =>
              <Input id={id} dir="ltr" aria-describedby={id + "-hint"} aria-invalid={error === "menu.needPhone"}
                type="tel" maxLength={32} value={draft.whatsappNumber ?? ""} placeholder="+970"
                onChange={e => patch({ whatsappNumber: toWesternDigits(e.target.value) })} />
            }</Field>
            <Choice label={t("menu.locale")} options={[["ar", "العربية"], ["en", "English"]]} value={draft.defaultLocale}
              onChange={defaultLocale => patch({ defaultLocale })} />
            <Choice label={t("menu.availability")} options={(["schedule", "open", "closed"] as const).map(option =>
              [option, t(`menu.${option}`)] as const)} value={draft.availabilityOverride}
              onChange={availabilityOverride => patch({ availabilityOverride })} />
          </div>
          <fieldset className="mt-6 min-w-0">
            <legend className="text-base font-semibold">{t("menu.service")}</legend>
            <div className="mt-2 grid gap-x-4 sm:grid-cols-3">
              {serviceModes.map(mode => <SettingToggle key={mode} label={t(`menu.${mode}`)} checked={draft.serviceModes.includes(mode)}
                onChange={active => patch({ serviceModes: active ? [...draft.serviceModes, mode] : draft.serviceModes.filter(m => m !== mode) })} />)}
            </div>
          </fieldset>
        </SettingsSection>
        <MenuHours draft={draft} patch={patch} />
        <MenuDesign draft={draft} patch={patch} />
      </fieldset>
      <div className="min-w-0 space-y-4 sm:space-y-6">
        {!stale && (saved.enabled ? <MenuShare saved={saved} focus={save.isSuccess && save.variables === "publish"} /> : <p className="text-sm text-muted-foreground">{t("menu.shareHint")}</p>)}
        <MenuPreview draft={draft} />
      </div>
    </div>
    <div className="sticky bottom-0 z-10 max-h-[42dvh] space-y-2 overflow-auto bg-background pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] [@media(max-height:30rem)]:static">
      {error && <p className="text-sm font-medium text-destructive" role="alert">{t(error)}</p>}
      {publishHint && <p className="text-sm text-muted-foreground">{t(publishHint)}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2 [&>button]:max-w-full [&>button]:whitespace-normal [&>button]:text-base">
        {stale ? <Button disabled={busy} variant="outline" onClick={() => reload.mutate()}>{t("settings.reload")}</Button> : <>
          {dirty && <Button className="me-auto" variant="ghost" disabled={busy}
            onClick={() => { setDraft(saved); save.reset(); }}>{t("settings.revert")}</Button>}
          {saved.enabled ? <>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm("pause")}><Pause />{t("menu.pause")}</Button>
            <Button disabled={!dirty || busy || !!publishIssue} onClick={() => save.mutate("update")}>
              <Check />{t(busy ? "common.loading" : "menu.update")}
            </Button>
          </> : <>
            <Button variant="outline" disabled={!dirty || busy || !!draftIssue} onClick={() => save.mutate("save")}>
              {t(busy && save.variables === "save" ? "common.loading" : "menu.save")}
            </Button>
            <Button disabled={busy || !!publishIssue} onClick={() => setConfirm("publish")}>
              <Send />{t(busy && save.variables === "publish" ? "common.loading" : "menu.publish")}
            </Button>
          </>}
        </>}
      </div>
    </div>
    <AlertDialog open={!!confirm} onOpenChange={open => { if (!open) setConfirm(undefined); }}>
      <AlertDialogContent className="max-w-[min(28rem,94vw)]">
        <AlertDialogHeader>
          <AlertDialogTitle>{t(pausing ? "menu.pause" : "menu.publish")}</AlertDialogTitle>
          <AlertDialogDescription>{t(pausing ? "menu.pauseText" : "menu.confirmText")}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-w-0 space-y-1 break-all font-medium" dir="ltr">
          <p>{pausing ? saved.publicUrl : "/" + draft.slug}</p>
          {!pausing && <p>+{number}</p>}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction disabled={busy} onClick={() => { if (confirm) save.mutate(confirm); }}>
            {t(pausing ? "menu.confirmPause" : "menu.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
