import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { AmountInput } from "@/components/AmountInput";
import { Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { productDraft, readProduct, type ProductData } from "@/features/products/utils/productDraft";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { documentScope } from "@/services/preferences";
import type { Product } from "@/types";
import { catalogName } from "@/utils/catalog";
import { toWesternDigits } from "@/utils/numbers";
import { resolveScan } from "@/utils/resolveScan";

interface Props {
  code: string;
  onCreated: (product: Product) => void;
  onClose: () => void;
}

export function QuickProduct({ code, ...props }: Props) {
  const { abilities, restricted, selectedStore } = useAuth();
  const { t, locale } = useI18n();
  const barcode = toWesternDigits(code.trim());
  const allowed = selectedStore && !restricted && hasAbility(abilities, "catalog.write");
  if (!allowed || !barcode || barcode.length > 80) {
    return <Dialog open onOpenChange={open => { if (!open) props.onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("products.add")}</DialogTitle>
          <DialogDescription role="alert">{!allowed ? t("catalog.denied") : locale === "ar"
            ? "تحقّق من الباركود. الحد الأقصى 80 حرفاً." : "Check the barcode. Use up to 80 characters."}</DialogDescription>
        </DialogHeader>
        <Button variant="outline" onClick={props.onClose}>{t("common.close")}</Button>
      </DialogContent>
    </Dialog>;
  }
  return <Registration key={selectedStore.id + ":" + barcode} code={barcode} storeId={selectedStore.id} {...props} />;
}

function Registration({ code, storeId, onCreated, onClose }: Props & { storeId: string }) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const client = useQueryClient();
  const network = useNetworkStatus();
  const [scope] = useState(documentScope);
  const [primary, setPrimary] = useState("");
  const [price, setPrice] = useState("");
  const submitting = useRef(false);
  // find-by-code only returns active products. Archived codes still belong to their original owner.
  const check = useQuery({
    queryKey: ["quick-product", storeId, code],
    queryFn: async ({ signal }) => {
      const products = await api.products.list({ active: "all", search: code }, signal);
      if (scope !== documentScope() || products.some(p => p.storeId !== storeId)) throw new Error("Session changed");
      return resolveScan(products, code) ?? null;
    },
    retry: false, staleTime: 0, gcTime: 0, networkMode: "always",
  });
  const data = readProduct({ ...productDraft(undefined, locale), primary, price, barcode: code,
    trackStock: true, menuVisible: false }, locale);
  const save = useMutation({
    mutationFn: async (input: ProductData) => {
      if (network.status === "offline") await network.retry();
      if (scope !== documentScope()) throw new Error("Session changed");
      const product = await api.products.create(input);
      if (product.storeId !== storeId || !product.active || !resolveScan([product], code)) {
        throw new ApiError(409, "code_changed", "Product identity changed");
      }
      return product;
    },
  });
  const pending = save.isPending;
  const existing = check.data;
  const ready = check.isSuccess && !check.isFetching && !pending && !save.isSuccess;
  const finish = (product: Product) => {
    if (scope !== documentScope()) return;
    for (const key of ["products", "categories"]) void client.invalidateQueries({ queryKey: [key] });
    onCreated(product);
  };
  const submit = () => {
    if (!data || !ready || existing || submitting.current || scope !== documentScope()) return;
    submitting.current = true;
    save.mutate(data, {
      onSuccess: finish,
      onError: cause => {
        submitting.current = false;
        // A competing clerk may have won the race after our first check.
        if (!(cause instanceof ApiError) || cause.fields?.barcode || cause.fields?.sku || cause.status === 409) void check.refetch();
      },
    });
  };
  const failure = save.error instanceof ApiError ? save.error : undefined;
  const message = failure?.status === 403 ? t("catalog.denied")
    : failure?.code === "code_changed" ? t("catalog.stale")
    : failure?.fields?.barcode || failure?.fields?.sku ? t("catalog.duplicate")
    : !failure?.status || failure.status >= 500 ? t("catalog.noSave") : t("catalog.saveFailed");
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent aria-busy={pending} className="[overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>{t("products.add")}</DialogTitle>
        <DialogDescription>{t("products.barcode")} · <bdi dir="ltr" className="font-mono text-base text-foreground">{code}</bdi></DialogDescription>
      </DialogHeader>
      {existing === "ambiguous" ? <p role="alert">{t("pos.scan.multiple")}</p> : existing ? <div role="status" className="grid gap-2">
        <p>{existing.active ? (ar ? "هذا المنتج مسجّل من قبل." : "This product is already registered.")
          : (ar ? "هذا المنتج غير نشط. أعد تفعيله من المنتجات." : "This product is inactive. Restore it in Products.")}</p>
        <p className="font-semibold"><bdi>{catalogName(existing, locale)}</bdi> · <Money value={existing.price} /></p>
      </div> : <fieldset className="grid min-w-0 gap-3 text-sm font-medium" disabled={pending}>
        <label className="grid gap-1.5">{t("common.name")}
          <Input autoFocus dir="auto" autoComplete="off" maxLength={160} value={primary} onChange={e => setPrimary(e.target.value)} />
        </label>
        <div className="grid gap-1.5">
          <label htmlFor="quick-price">{ar ? "سعر البيع للقطعة" : "Sale price per piece"}</label>
          <AmountInput id="quick-price" explainMoneyError value={price} onValueChange={setPrice} />
        </div>
        <p className="text-muted-foreground">{ar ? "هذا السعر للكاشير. يبدأ المخزون بصفر. أدخل الكمية والتكلفة عند الاستلام."
          : "This is the till price. Stock starts at zero. Enter quantity and cost when receiving."}</p>
      </fieldset>}
      {check.isError ? <p role="alert" className="text-destructive">{ar ? "تعذّر التحقّق من الرمز." : "Couldn’t check this code."}</p>
        : !existing && save.isError && <p role="alert" className="text-destructive">{message}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
        {check.isError ? <Button disabled={check.isFetching} onClick={() => void check.refetch()}>{t("common.retry")}</Button>
          : existing ? existing !== "ambiguous" && existing.active && <Button disabled={!ready} onClick={() => finish(existing)}>
            {ar ? "استخدام المنتج المسجّل" : "Use existing product"}</Button>
          : <Button disabled={!ready || !data} onClick={submit}>{t(pending || check.isFetching ? "common.loading" : "common.save")}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
