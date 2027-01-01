import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { ApiError } from "@/services/http";

function failure(error: unknown): TranslationKey {
  if (!(error instanceof ApiError)) return "catalog.saveFailed";
  if (error.status === 403) return "catalog.denied";
  if (!error.status || error.status >= 500) return "catalog.noSave";
  const fields = error.fields;
  if (fields?.expectedCost) return "catalog.costChanged";
  if (fields?.group) return "modifiers.linked";
  if (fields?.version || fields?.expectedSaleUnit || fields?.expectedSaleUnits || fields?.expectedValues) return "catalog.stale";
  if (fields?.barcode || fields?.sku) return "catalog.duplicate";
  if (fields?.unit) return "catalog.unitLock";
  if (fields?.trackStock) return "catalog.trackingLock";
  if (fields?.categoryId) return "catalog.choose";
  if (fields?.delta || fields?.stockQty || fields?.stock) return "catalog.adjustFailed";
  return "catalog.saveFailed";
}

export function useCatalogSave(save: () => Promise<unknown>, onSaved: () => void) {
  const network = useNetworkStatus();
  const { t } = useI18n();
  const mutation = useMutation({
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      return save();
    },
    onSuccess: () => {
      // Show the save confirmation at full contrast as soon as the dialog closes.
      toast.success(t("catalog.saved"), { id: "catalog-saved", className: "transition-none" });
      onSaved();
    },
  });
  const errorKey = mutation.isError && failure(mutation.error);
  return {
    errorKey,
    submit: mutation.mutate,
    pending: mutation.isPending,
    error: errorKey && t(errorKey),
    resetError: mutation.reset,
  };
}
