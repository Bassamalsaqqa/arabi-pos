import { LogOut, Monitor, PanelLeftClose, PanelLeftOpen, Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { LangSwitch } from "@/components/LangSwitch";
import { HeaderBranchSwitcher } from "@/components/layout/HeaderBranchSwitcher";
import { useAuth } from "@/app/AuthProvider";
import { hasAbility } from "@/app/abilities";
import { useSidebarVisibility } from "@/app/SidebarVisibility";
import { useTopBarSlot } from "@/app/TopBarSlot";
import { useI18n } from "@/i18n/I18nProvider";

export function AppTopBar({ onStaff, onRegister, onLogout }: { onRegister: () => void; onStaff: () => void; onLogout: () => void }) {
  const { t } = useI18n();
  const { user, register, abilities } = useAuth();
  const { visible, toggle } = useSidebarVisibility();
  const { actions } = useTopBarSlot();
  const label = visible ? t("sidebar.hide") : t("sidebar.show");

  return (
    <header className="shop-header shrink-0 items-center gap-1 border-b bg-card px-3">
      <Button variant="ghost" size="icon" onClick={toggle} aria-label={label} title={label}>
        {visible ? <PanelLeftClose className="rtl:rotate-180" /> : <PanelLeftOpen className="rtl:rotate-180" />}
      </Button>
      <HeaderBranchSwitcher />
      <div className="flex min-w-0 flex-1 items-center">{actions}</div>
      <LangSwitch />
      <SunMoonSwitch />
      {register && hasAbility(abilities, "pos.sell") && <Button variant="ghost" className="min-w-0 px-2" onClick={onRegister}
        title={t("team.changeDevice")} aria-label={[register.name, register.code, t("team.changeDevice")].join(" · ")}>
        <Monitor /><bdi className="max-w-36 truncate">{register.name}</bdi><bdi className="max-w-16 truncate text-muted-foreground">{register.code}</bdi>
      </Button>}
      {hasAbility(abilities, "pos.sell") && (
        <Button variant="ghost" className="min-w-0 px-2" onClick={onStaff} title={t("staff.changeEmployee")} aria-label={user?.name + " · " + t("staff.changeEmployee")}>
          <Repeat2 /><span className="grid min-w-0 text-start"><bdi className="max-w-36 truncate">{user?.name}</bdi>
            {user && <span className="truncate text-sm font-medium text-muted-foreground">{t(`users.role.${user.role}`)}</span>}
          </span>
        </Button>
      )}
      <Button variant="ghost" size="icon" onClick={onLogout} title={t("nav.logout")} aria-label={t("nav.logout")}>
        <LogOut className="rtl:rotate-180" />
      </Button>
    </header>
  );
}
