import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Check, Notebook, ReceiptText, Store as StoreIcon, Users } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useStore } from "@/app/StoreProvider";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/components/QueryState";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { StoreSettingsDocument } from "@/types";
import { readMoney } from "@/utils/numbers";
import { PaymentSettings } from "./components/PaymentSettings";
import { ReceiptSettings } from "./components/ReceiptSettings";
import type { Editor } from "./components/SettingsControls";
import { ShopSettings } from "./components/ShopSettings";
import { StaffSettings } from "./components/StaffSettings";

const OnlineMenuSettings = lazy(() => import("./components/OnlineMenuSettings").then(m => ({ default: m.OnlineMenuSettings })));
const sections = [
  ["store", "settings.shop", StoreIcon],
  ["payments", "settings.tenders", Banknote],
  ["receipt", "settings.ticket", ReceiptText],
  ["staff", "settings.staff", Users],
  ["menu", "settings.menu", Notebook],
] as const;

const queryKey = (id: string) => ["settings", "store", id];
const clean = (lines: string[]) => Array.from(new Set(lines.map(line => line.trim()).filter(Boolean)));
const amountText = (n: number) => Number(n).toFixed(2);

function validLogo(url: string) {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export default function SettingsPage() {
  const { store } = useStore();
  const { t, locale } = useI18n();
  const settings = useQuery({
    queryKey: queryKey(store?.id ?? ""), queryFn: api.store.getStoreSettings, enabled: !!store, staleTime: 0, gcTime: 0,
  });
  return <PageContainer>
    <PageHeader title={t("settings.title")} subtitle={locale === "ar" && store?.nameAr || store?.name} divider={false} />
    {!store || !settings.isSuccess ? <QueryState query={settings} /> :
      <StoreEditor key={store.id} initial={settings.data} />}
  </PageContainer>;
}

function StoreEditor({ initial }: { initial: StoreSettingsDocument }) {
  const { t } = useI18n();
  const network = useNetworkStatus();
  const { store, setStore } = useStore();
  const cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const active = sections.find(([key]) => key === params.get("section"))?.[0] ?? "store";
  const [menuDirty, setMenuDirty] = useState(false);
  const [base, setBase] = useState(initial);
  const [settings, edit] = useState(initial.settings);
  const [limit, setLimit] = useState(amountText(initial.settings.discounts.cashierMaxPercent));
  const [threshold, setThreshold] = useState(amountText(initial.settings.cashControl.varianceApprovalThreshold));
  const percent = settings.operations.permissionMode === "manager_pin_optional"
    ? base.settings.discounts.cashierMaxPercent : readMoney(limit);
  const variance = readMoney(threshold);
  const dirty = settings !== base.settings && JSON.stringify(base.settings) !== JSON.stringify(settings)
    || limit !== amountText(base.settings.discounts.cashierMaxPercent)
    || threshold !== amountText(base.settings.cashControl.varianceApprovalThreshold);
  const url = settings.sidebar.logoUrl?.trim();
  const problem = !settings.profile.storeName.trim() ? "settings.noName"
    : url && url !== base.settings.sidebar.logoUrl && !validLogo(url) ? "settings.logoError"
    : !Object.values(settings.payments).some(Boolean) ? "settings.disabled"
    : percent == null || percent > 100 || variance == null || variance > 999999999.99 ? "settings.checkValues" : null;

  const correction = !problem ? null : problem === "settings.noName" || problem === "settings.logoError" ? "store" : "payments";
  const form = useRef<HTMLFieldSetElement>(null);
  const returnToField = useRef(false);
  useLayoutEffect(() => {
    if (!returnToField.current) return;
    returnToField.current = false;
    const selector = problem === "settings.disabled" ? '[data-payment-method] [role="switch"]:enabled' : '[aria-invalid="true"]';
    const field = form.current?.querySelector<HTMLElement>(selector);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }, [active, problem]);

  const resetDraft = (doc: StoreSettingsDocument) => {
    const next = doc.settings;
    setBase(doc);
    edit(next);
    setLimit(amountText(next.discounts.cashierMaxPercent));
    setThreshold(amountText(next.cashControl.varianceApprovalThreshold));
  };
  const load = (doc: StoreSettingsDocument) => {
    resetDraft(doc);
    if (!store) return;
    const next = doc.settings;
    cache.setQueryData(queryKey(store.id), doc);
    const { storeName, storeNameAr, address, phone, businessType, taxNumber } = next.profile;
    setStore({ ...store, name: storeName, nameAr: storeNameAr, address, phone, businessType, taxNumber,
      logoUrl: next.sidebar.logoUrl, currency: next.currency.code, settings: next, questionsAvailable: doc.questionsAvailable });
  };
  const reload = useMutation({ mutationFn: api.store.getStoreSettings, onSuccess: load });
  const save = useMutation({
    mutationFn: async () => {
      if (percent == null || variance == null || problem) throw new Error("Invalid settings");
      if (network.status === "offline") await network.retry();
      const { categories, businessTypes } = settings.presets;
      return api.store.updateStoreSettings({
        ...settings, discounts: { cashierMaxPercent: percent },
        cashControl: { ...settings.cashControl, varianceApprovalThreshold: variance },
        presets: { ...settings.presets, categories: clean(categories), businessTypes: clean(businessTypes) },
      }, base.revision);
    },
    onSuccess: doc => { load(doc); toast.success(t("settings.saved")); },
  });
  const fields = save.error instanceof ApiError ? save.error.fields : undefined;
  const rejected = (field: string) => !!fields?.[field] || save.error?.message === field;
  const stale = rejected("revision");
  const lockError = rejected("settings.currency.code") ? "settings.lock"
    : rejected("settings.localization.timezone") ? "settings.zoneLocked"
    : rejected("settings.payments.storeCreditEnabled") ? "settings.creditLocked"
    : rejected("settings.payments.cashEnabled") ? "settings.cashLocked" : null;
  const error = reload.isError ? "settings.error" : stale ? "settings.stale" : lockError ??
    (fields?.["settings.sidebar.logoUrl"] ? "settings.logoError" : save.isError ? "settings.error" : null);
  const busy = save.isPending || reload.isPending;
  const patch: Editor["patch"] = (key, change) => {
    if (busy) return;
    if (lockError && Object.keys(change).some(field => rejected("settings." + key + "." + field))) {
      save.reset();
      reload.reset();
    }
    edit(current => {
      const next = { ...current, [key]: { ...current[key], ...change } };
      if (key === "profile" && current.sidebar.displayName === current.profile.storeName) {
        next.sidebar = { ...current.sidebar, displayName: next.profile.storeName };
      }
      return next;
    });
  };
  const editor = { settings, patch };
  return <div className="min-w-0 space-y-5">
    <nav aria-label={t("settings.title")} className="flex flex-wrap gap-x-3 gap-y-1 border-b sm:gap-x-6">
      {sections.map(([key, label, Icon]) => <button key={key} type="button" aria-pressed={active === key}
        onClick={() => setParams({ section: key }, { replace: true })}
        className="flex min-h-11 items-center justify-center gap-2 border-b-2 border-transparent px-1 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:font-bold aria-pressed:text-foreground">
        <Icon aria-hidden className="hidden size-4 sm:inline" />{t(label)}
        {key === "menu" && menuDirty && <span aria-hidden className="size-2 rounded-full bg-primary" />}
      </button>)}
    </nav>
    <fieldset ref={form} disabled={busy} className="min-w-0 [&_:focus]:scroll-mb-32">
      {active === "store" && <ShopSettings {...editor} currencyLocked={base.currencyLocked} timezoneLocked={base.timezoneLocked}
        questionsAvailable={base.questionsAvailable} invalidLogo={problem === "settings.logoError"} />}
      {active === "payments" && <PaymentSettings {...editor} paymentLocks={base.paymentLocks}
        limit={limit} setLimit={setLimit} threshold={threshold} setThreshold={setThreshold} />}
      {active === "receipt" && <ReceiptSettings {...editor} />}
      {active === "staff" && <StaffSettings />}
    </fieldset>
    {(active === "menu" || menuDirty) && <div hidden={active !== "menu"}>
      {dirty && <p className="mb-3 text-sm text-muted-foreground">{t("menu.separate")}</p>}
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <OnlineMenuSettings onDirty={setMenuDirty} />
      </Suspense>
    </div>}
    {active !== "menu" && (dirty || active !== "staff") &&
      <div className="sticky bottom-0 z-10 space-y-2 border-t bg-background pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] [@media(max-height:30rem)]:static">
        {(problem || error) && <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-destructive" role="alert">
          <span id="settings-problem">{t((problem ?? error)!)}</span>
          {correction && correction !== active && <Button variant="outline" className="max-w-full whitespace-normal text-foreground"
            disabled={busy} onClick={() => {
              returnToField.current = true;
              setParams({ section: correction }, { replace: true });
            }}>
            {t("common.edit")} · {t(correction === "store" ? "settings.shop" : "settings.tenders")}
          </Button>}
          {(stale || lockError) && <Button variant="outline" disabled={busy} onClick={() => reload.mutate(undefined, { onSuccess: () => save.reset() })}>
            {t("settings.reload")}
          </Button>}
        </div>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {dirty && <span className="me-auto hidden text-sm text-muted-foreground sm:block">{t("settings.dirty")}</span>}
          {dirty && !stale && !lockError && <Button disabled={busy} variant="ghost" onClick={() => { resetDraft(base); save.reset(); reload.reset(); }}>{t("settings.revert")}</Button>}
          <Button className="min-h-12 max-w-full whitespace-normal" disabled={!dirty || busy || !!problem || stale || !!lockError} onClick={() => save.mutate()}>
            <Check />{t(busy ? "common.loading" : "settings.save")}
          </Button>
        </div>
      </div>}
  </div>;
}
