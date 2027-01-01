import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useI18n } from "@/i18n/I18nProvider";
import { catalogName } from "@/utils/catalog";
import type { Store } from "@/types";
import { useAuth } from "./AuthProvider";
import { BranchContext } from "./useBranchSelection";

export function BranchSelection({ children }: { children: ReactNode }) {
  const { locale, t } = useI18n();
  const { selectedStore, selectStore } = useAuth();
  const { pathname, search } = useLocation();
  const client = useQueryClient();
  const blocked = useRef<string>();
  const [confirm, setConfirm] = useState<Store>();
  const [switching, setSwitching] = useState(false);
  const ar = locale === "ar";
  const pick = async (branch: Store, confirmed = false) => {
    if (switching || branch.id === selectedStore?.id) return;
    if (blocked.current || client.isMutating()) {
      toast.error(blocked.current || (ar ? "انتظر حتى تنتهي العملية قبل تبديل الفرع." : "Wait for the current action to finish before switching branches."));
      return;
    }
    // Modal editors already prevent access to the switcher. These editors are inline.
    const path = pathname.replace(/\/+$/, "").toLowerCase();
    const documentOpen = (path === "/purchase-orders" || path === "/inventory-transfers")
      && document.querySelector("main fieldset");
    const countOpen = path === "/stock-counts" && new URLSearchParams(search).has("count");
    if (!confirmed && (documentOpen || countOpen || path === "/settings")) {
      setConfirm(branch);
      return;
    }
    setSwitching(true);
    try {
      await selectStore(branch.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      toast.error([t("auth.counted"), t("pos.storageFailed")].includes(message) ? message : t("auth.switchFailure"));
    } finally {
      setSwitching(false);
    }
  };

  return <BranchContext.Provider value={{ pick, blocked, switching }}>
    {children}
    <AlertDialog open={!!confirm || switching} onOpenChange={open => { if (!open) setConfirm(undefined); }}>
      <AlertDialogContent>
        <AlertDialogTitle>{t("branch.switch")} {confirm && <bdi>{catalogName(confirm, locale)}</bdi>}</AlertDialogTitle>
        <AlertDialogDescription>{switching ? t("common.loading") : ar
          ? "قد تفقد التغييرات غير المحفوظة. ألغِ التبديل للعودة وحفظها."
          : "You may lose unsaved changes. Cancel to go back and save them."}</AlertDialogDescription>
        {!switching && confirm && <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => void pick(confirm, true)}>{t("branch.switch")}</AlertDialogAction>
        </AlertDialogFooter>}
      </AlertDialogContent>
    </AlertDialog>
  </BranchContext.Provider>;
}
