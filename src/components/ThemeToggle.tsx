import { Moon, Sun, Monitor, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useColorMode, type ColorMode } from "@/app/ColorModeProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";

type Variant = "default" | "sidebar" | "topbar";

interface Props {
  variant?: Variant;
  className?: string;
  showLabel?: boolean;
}

export function ThemeToggle({ variant = "default", className, showLabel = false }: Props) {
  const { mode, resolved, setMode } = useColorMode();
  const { t } = useI18n();

  const triggerClass = cn(
    "gap-2",
    variant === "sidebar" &&
      "w-full justify-start text-sidebar-muted hover:text-sidebar-active-foreground hover:bg-sidebar-accent rounded-lg",
    variant === "topbar" && "text-white hover:bg-white/10 hover:text-white ring-1 ring-white/10",
    className,
  );

  const Icon = resolved === "dark" ? Moon : Sun;

  const items: { value: ColorMode; label: string; icon: typeof Sun }[] = [
    { value: "light", label: t("theme.light"), icon: Sun },
    { value: "dark", label: t("theme.dark"), icon: Moon },
    { value: "system", label: t("theme.system"), icon: Monitor },
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={variant === "sidebar" || showLabel ? "sm" : "icon"}
          className={triggerClass}
          title={t("theme.toggle")}
          aria-label={t("theme.toggle")}
        >
          <Icon className="h-4 w-4" />
          {(variant === "sidebar" || showLabel) && (
            <span className="truncate">{t("theme.toggle")}</span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel>{t("theme.toggle")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.map((it) => {
          const ItemIcon = it.icon;
          const active = mode === it.value;
          return (
            <DropdownMenuItem key={it.value} onClick={() => setMode(it.value)} className="gap-2">
              <ItemIcon className="h-4 w-4 opacity-80" />
              <span className="flex-1">{it.label}</span>
              {active && <Check className="h-4 w-4 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
