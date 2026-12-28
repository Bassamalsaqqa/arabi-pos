import type { ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";

export function LoginPassword({ visible, toggle, className, ...input }: Pick<ComponentProps<typeof Input>,
  "value" | "onChange" | "autoFocus" | "disabled" | "className"> & { visible: boolean; toggle: () => void }) {
  const { t, dir } = useI18n();
  return <div className="grid min-w-0 gap-1.5">
    <Label htmlFor="password" className="text-base">{t("login.password")}</Label>
    <div className="relative min-w-0">
      <Input id="password" name="password" required dir="ltr" maxLength={255} type={visible ? "text" : "password"}
        autoComplete="current-password" {...input}
        className={cn("md:text-base", dir === "rtl" ? "ps-12" : "pe-12", className)} />
      <Button type="button" variant="ghost" size="icon" className="absolute end-0 top-1/2 -translate-y-1/2"
        aria-label={t(visible ? "login.hide" : "login.show")} aria-pressed={visible} aria-controls="password"
        disabled={input.disabled} onClick={toggle}>
        {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
    </div>
  </div>;
}
