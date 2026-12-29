import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformChoice } from "./PlatformChoice";
import type { PlatformKey } from "@/i18n/platform";
import { cn } from "@/lib/utils";
import { ApiError } from "@/services/http";
import { failedField, usePlatform } from "../usePlatform";

export function Back({ to = "/admin/tenants", children }: { to?: string; children?: ReactNode }) {
  const { text } = usePlatform();
  return <Link to={to} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline">
    <ArrowLeft className="size-4 rtl:rotate-180" />{children ?? text("shops")}
  </Link>;
}

export function ResultSummary({ children, clear }: { children: ReactNode; clear?: () => void }) {
  const { text } = usePlatform();
  const count = useRef<HTMLSpanElement>(null);
  return <div role="status" className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
    <span ref={count} tabIndex={-1} className="text-sm font-medium text-muted-foreground">{children}</span>
    {clear && <Button type="button" variant="outline" onClick={() => {
      clear();
      count.current?.focus();
    }}>
      <RotateCcw aria-hidden />{text("clearFilters")}
    </Button>}
  </div>;
}

export function Field({ id, label, hint, className, ...input }: ComponentProps<typeof Input> & {
  label: string; id: string; hint?: ReactNode;
}) {
  return <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} autoComplete="off" dir="auto" aria-describedby={hint ? id + "-hint" : undefined}
      className="aria-[invalid=true]:border-destructive" {...input} />
    {hint && <span id={id + "-hint"} className="text-sm text-muted-foreground">{hint}</span>}
  </div>;
}

export function Choice(props: ComponentProps<typeof PlatformChoice> & { id: string }) {
  return <PlatformChoice segments {...props} />;
}

export function Password({ value, update, minimum }: { value: string; update: (value: string) => void; minimum: number }) {
  const { text, t } = usePlatform();
  const [visible, setVisible] = useState(false);
  return <div className="grid min-w-0 content-start gap-1.5">
    <Label htmlFor="ownerPassword">{text("newPassword")}</Label>
    <div className="relative">
      <Input id="ownerPassword" value={value} required autoComplete="new-password"
        type={visible ? "text" : "password"} className="pe-12" minLength={minimum} maxLength={255}
        aria-describedby="password-hint" onChange={e => update(e.target.value)} />
      <Button type="button" variant="ghost" size="icon" aria-pressed={visible} className="absolute end-0 top-1/2 -translate-y-1/2" aria-controls="ownerPassword"
        aria-label={t(visible ? "login.hide" : "login.show")} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff /> : <Eye />}
      </Button>
    </div>
    <span id="password-hint" className="text-sm text-muted-foreground">{text("minimum")} · {minimum}</span>
  </div>;
}

const fields: Record<string, PlatformKey> = {
  revision: "changed", ownerEmail: "emailUsed", ownerPassword: "passwordRule", password: "passwordRule",
  companyCode: "codeUsed", planRevision: "reviewPlan", planId: "reviewPlan", plan: "reviewPlan", rate: "reviewPlan", expectedTrialDurationDays: "reviewPlan",
  preset: "samplesRestricted", openShifts: "closeFirst", owner: "noOwner", demoAccess: "disabledDemo",
};

export function SaveError({ error, reload, labels }: {
  error: unknown; reload?: () => void; labels?: Record<string, PlatformKey>;
}) {
  const { text } = usePlatform();
  if (!error) return null;
  const field = failedField(error);
  const message = field ? labels?.[field] ?? fields[field] ?? "invalid"
    : error instanceof ApiError && error.status === 422 ? "invalid" : "noSave";
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-destructive">
    <p>{text(message)}</p>
    {reload && <Button variant="outline" type="button" className="text-foreground" onClick={reload}>{text("reload")}</Button>}
  </div>;
}

export function Pair({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5 text-sm">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 font-medium"><bdi>{children || (children === 0 ? 0 : "—")}</bdi></dd>
  </div>;
}

export function DisclosureLabel() {
  const { t, locale } = usePlatform();
  return <span aria-hidden className="rounded-xl bg-primary-soft px-3 py-2 font-semibold text-primary">
    <span className="group-open:hidden">{locale === "ar" ? "عرض" : "Show"}</span>
    <span className="hidden group-open:inline">{t("common.close")}</span>
  </span>;
}
