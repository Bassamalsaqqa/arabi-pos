import { Check, Repeat2 } from "lucide-react";
import { useBranchSelection } from "@/app/useBranchSelection";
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
import { catalogName } from "@/utils/catalog";

export function HeaderBranchSwitcher({ compact = false }: { compact?: boolean }) {
  const { store } = useStore();
  const { tenant, stores, selectedStore } = useAuth();
  const { t, locale } = useI18n();
  const { pick, switching } = useBranchSelection();

  if (!tenant) return null;

  const tenantName = catalogName(tenant, locale);
  const branch = store ?? selectedStore;
  const branchName = branch ? catalogName(branch, locale) : t("branch.select");

  const sidebar = store?.settings?.sidebar ?? store?.sidebar;
  const displayName = sidebar?.displayName && sidebar.displayName !== store?.name ? sidebar.displayName : tenantName;
  const logo = sidebar?.logoUrl || store?.logoUrl;
  const identity = compact ? <bdi className="line-clamp-2 min-w-0 text-start font-bold text-foreground [overflow-wrap:anywhere]">{branchName}</bdi> : <>
    <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-primary-soft font-bold text-primary">
      {logo ? <img alt="" src={logo} referrerPolicy="no-referrer" className="size-full object-contain" /> :
        <bdi className="max-w-full truncate">{sidebar?.logoPlaceholder || sidebar?.logoInitials || displayName.slice(0, 2)}</bdi>}
    </span>
    <span className="grid min-w-0 text-start min-[864px]:max-w-[min(30vw,32rem)]">
      <bdi className="truncate font-bold">{branchName}</bdi>
      <bdi className="truncate text-sm text-muted-foreground">{displayName}{sidebar?.tagline && " · " + sidebar.tagline}</bdi>
    </span>
  </>;

  if (stores.length <= 1) {
    if (compact) return <bdi className="truncate font-bold text-foreground">{branchName}</bdi>;
    return (
      <div className="inline-flex h-11 min-w-0 items-center gap-2 px-2" title={`${tenantName} · ${branchName}`}>
        {identity}
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" className={compact ? "min-h-11 min-w-0 flex-1 justify-start gap-1 px-1 py-0 text-sm" : "min-w-0 px-2 py-1"} disabled={switching}
          title={[t("branch.switch"), tenantName, branchName].join(" · ")}>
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
          const name = catalogName(s, locale);
          const active = s.id === selectedStore?.id;
          return (
            <DropdownMenuItem key={s.id} onSelect={() => pick(s)} aria-current={active || undefined}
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
