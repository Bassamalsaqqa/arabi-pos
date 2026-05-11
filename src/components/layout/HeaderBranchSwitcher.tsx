import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Building2, Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";

export function HeaderBranchSwitcher() {
  const { tenant, stores, selectedStore, selectStore } = useAuth();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  if (!tenant) return null;

  const tenantName = locale === "ar" && tenant.nameAr ? tenant.nameAr : tenant.name;
  const branchName = selectedStore
    ? (locale === "ar" && selectedStore.nameAr ? selectedStore.nameAr : selectedStore.name)
    : t("branch.select");

  // Single-branch tenants: render a plain compact chip (no menu).
  if (stores.length <= 1) {
    return (
      <div
        className="hidden md:inline-flex items-center gap-2 h-9 ps-1.5 pe-3 rounded-full border border-border bg-muted/40 text-xs min-w-0"
        title={`${tenantName} · ${branchName}`}
      >
        <span className="h-6 w-6 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
          <Building2 className="h-3.5 w-3.5" />
        </span>
        <span className="text-muted-foreground truncate max-w-[120px]">{tenantName}</span>
        <span className="text-muted-foreground/60">·</span>
        <span className="font-semibold truncate max-w-[140px]">{branchName}</span>
      </div>
    );
  }

  const handlePick = async (id: string) => {
    if (id === selectedStore?.id) return;
    try {
      const ls = window.localStorage;
      Object.keys(ls).forEach((k) => {
        if (k.startsWith("pos.heldCarts") || k.startsWith("pos.cart") || k.startsWith("pos.favorites")) {
          ls.removeItem(k);
        }
      });
    } catch {
      /* noop */
    }
    await selectStore(id);
    await queryClient.invalidateQueries();
    navigate("/pos");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-2 ps-1.5 pe-2 rounded-full border-border bg-muted/40 hover:bg-muted/70 min-w-0"
          title={t("branch.switch")}
        >
          <span className="h-6 w-6 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Building2 className="h-3.5 w-3.5" />
          </span>
          <span className="hidden md:flex items-center gap-1.5 text-xs min-w-0">
            <span className="text-muted-foreground truncate max-w-[100px]">{tenantName}</span>
            <span className="text-muted-foreground/60">·</span>
            <span className="font-semibold truncate max-w-[140px]">{branchName}</span>
          </span>
          <span className="md:hidden text-xs font-semibold truncate max-w-[120px]">{branchName}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex items-center gap-2">
          <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">{tenantName}</div>
            <div className="text-sm font-semibold truncate">{t("branch.switch")}</div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {stores.map((s) => {
          const name = locale === "ar" && s.nameAr ? s.nameAr : s.name;
          const active = s.id === selectedStore?.id;
          return (
            <DropdownMenuItem key={s.id} onClick={() => handlePick(s.id)} className="relative ps-8 pe-2">
              <span className="absolute start-2 top-1/2 -translate-y-1/2 flex h-4 w-4 items-center justify-center">
                {active && <Check className="h-4 w-4 text-primary" />}
              </span>
              <span className="flex-1 truncate text-start">{name}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
