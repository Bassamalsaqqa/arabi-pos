import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

const CURRENCIES = ["EGP", "SAR", "AED", "KWD", "QAR", "USD", "EUR"];

export default function SettingsPage() {
  const { t } = useI18n();
  const { store, refresh } = useStore();
  const [name, setName] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [currency, setCurrency] = useState("EGP");
  const [phone, setPhone] = useState("");
  const [taxNumber, setTaxNumber] = useState("");
  const [address, setAddress] = useState("");

  useEffect(() => {
    if (store) {
      setName(store.name);
      setBusinessType(store.businessType ?? "");
      setCurrency(store.currency);
      setPhone(store.phone ?? "");
      setTaxNumber(store.taxNumber ?? "");
      setAddress(store.address ?? "");
    }
  }, [store]);

  const saveMut = useMutation({
    mutationFn: () => api.store.updateStore({ name, businessType, currency, phone, taxNumber, address }),
    onSuccess: () => { refresh(); toast.success(t("common.save")); },
  });

  return (
    <PageContainer>
      <PageHeader title={t("settings.title")} />
      <div className="card-surface p-6 max-w-3xl">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <Label className="mb-1.5 block">{t("settings.storeName")}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label className="mb-1.5 block">{t("settings.businessType")}</Label>
            <Input value={businessType} onChange={(e) => setBusinessType(e.target.value)} placeholder={t("settings.businessTypeHint")} />
          </div>
          <div>
            <Label className="mb-1.5 block">{t("settings.currency")}</Label>
            <select className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <Label className="mb-1.5 block">{t("common.phone")}</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} className="num" />
          </div>
          <div>
            <Label className="mb-1.5 block">{t("settings.taxNumber")}</Label>
            <Input value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} className="num" />
          </div>
          <div className="sm:col-span-2">
            <Label className="mb-1.5 block">العنوان / Address</Label>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </div>
        <div className="mt-6 flex justify-end">
          <Button className="bg-gradient-primary" onClick={() => saveMut.mutate()} disabled={saveMut.isPending}>{t("common.save")}</Button>
        </div>
      </div>
    </PageContainer>
  );
}
