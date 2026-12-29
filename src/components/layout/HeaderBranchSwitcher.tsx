import { useState } from "react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { Check, Repeat2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useStore } from "@/app/StoreProvider";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";

export function HeaderBranchSwitcher() {
  const { store } = useStore();
  const { tenant, stores, selectedStore, selectStore } = useAuth();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [switching, setSwitching] = useState(false);

  if (!tenant) return null;

  const tenantName = locale === "ar" && tenant.nameAr ? tenant.nameAr : tenant.name;
  const branchName = selectedStore
    ? (locale === "ar" && selectedStore.nameAr ? selectedStore.nameAr : selectedStore.name)
    : t("branch.select");

  const sidebar = store?.settings?.sidebar ?? store?.sidebar;
  const displayName = sidebar?.displayName && sidebar.displayName !== store?.name ? sidebar.displayName : tenantName;
  const logo = sidebar?.logoUrl || store?.logoUrl;
  const identity = <>
    <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-primary-soft font-bold text-primary">
      {logo ? <img alt="" src={logo} referrerPolicy="no-referrer" className="size-full object-contain" /> :
        <bdi className="max-w-full truncate">{sidebar?.logoPlaceholder || sidebar?.logoInitials || displayName.slice(0, 2)}</bdi>}
    </span>
    <span className="grid min-w-0 max-w-48 text-start">
      <bdi className="truncate font-bold">{displayName}</bdi>
      <bdi className="truncate text-sm text-muted-foreground">{branchName}{sidebar?.tagline && " · " + sidebar.tagline}</bdi>
    </span>
  </>;

  if (stores.length <= 1) {
    return (
      <div className="inline-flex h-11 min-w-0 items-center gap-2 px-2" title={`${tenantName} · ${branchName}`}>
        {identity}
      </div>
    );
  }

  const handlePick = async (id: string) => {
    if (switching || id === selectedStore?.id) return;
    setSwitching(true);
    try {
      await selectStore(id);
      navigate("/pos");
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      toast.error([t("auth.counted"), t("pos.storageFailed")].includes(message) ? message : t("auth.switchFailure"));
    } finally {
      setSwitching(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" className="min-w-0 px-2" disabled={switching}
          title={t("branch.switch")}>
          <span className="sr-only">{t("branch.switch")}</span>
          {identity}
          <Repeat2 aria-hidden className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
          <span className="text-base">{t("branch.switch")}</span>
          <bdi className="font-normal text-muted-foreground">{tenantName}</bdi>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {stores.map((s) => {
          const name = locale === "ar" && s.nameAr ? s.nameAr : s.name;
          const active = s.id === selectedStore?.id;
          return (
            <DropdownMenuItem key={s.id} onClick={() => handlePick(s.id)} aria-current={active || undefined}
              className="ps-8 pe-2 aria-[current=true]:font-bold">
              {active && <Check aria-hidden className="absolute start-2 size-4" />}
              <bdi className="min-w-0">{name}</bdi>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
