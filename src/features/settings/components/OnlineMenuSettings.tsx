import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { Download, ExternalLink, Plus, QrCode, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import type { OnlineMenuServiceMode, StoreOnlineMenu } from "@/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SettingsSection } from "./SettingsSection";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export function OnlineMenuSettings() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["settings", "online-menu"], queryFn: () => api.store.getOnlineMenu() });
  const [draft, setDraft] = useState<StoreOnlineMenu | null>(null);
  const [table, setTable] = useState("");
  const [qr, setQr] = useState("");

  useEffect(() => { if (data) setDraft(structuredClone(data)); }, [data]);
  const qrUrl = useMemo(() => {
    if (!draft?.publicUrl) return "";
    const clean = table.trim().replace(/[^A-Za-z0-9-]/g, "").slice(0, 20);
    return clean ? `${draft.publicUrl}?table=${encodeURIComponent(clean)}` : draft.publicUrl;
  }, [draft?.publicUrl, table]);
  useEffect(() => {
    if (!qrUrl) return setQr("");
    void QRCode.toDataURL(qrUrl, { width: 512, margin: 2, errorCorrectionLevel: "M" }).then(setQr);
  }, [qrUrl]);

  const save = useMutation({
    mutationFn: () => api.store.updateOnlineMenu(draft!),
    onSuccess: (saved) => {
      setDraft(structuredClone(saved));
      queryClient.setQueryData(["settings", "online-menu"], saved);
      toast.success(ar ? "تم حفظ إعدادات القائمة" : "Online menu settings saved");
    },
  });
  if (!draft) return null;

  if (!draft.available) return (
    <SettingsSection title={ar ? "القائمة الإلكترونية ورمز QR" : "Online menu and QR"} description={ar ? "هذه الميزة غير مشمولة في خطة المتجر الحالية." : "This feature is not included in the store's current plan."} actions={<QrCode className="h-5 w-5 text-muted-foreground" />}>
      <div className="rounded-md border border-dashed p-5 text-sm text-muted-foreground">{ar ? "يمكن لمسؤول النظام تفعيل القائمة الإلكترونية من إعدادات الخطط. ستبقى أي إعدادات سابقة محفوظة عند تغيير الخطة." : "A system administrator can enable Online Menu from plan settings. Existing configuration remains preserved across plan changes."}</div>
    </SettingsSection>
  );

  const patch = (value: Partial<StoreOnlineMenu>) => setDraft((current) => current ? { ...current, ...value } : current);
  const toggleMode = (mode: OnlineMenuServiceMode, checked: boolean) => patch({
    serviceModes: checked ? [...new Set([...draft.serviceModes, mode])] : draft.serviceModes.filter((item) => item !== mode),
  });

  return (
    <SettingsSection
      title={ar ? "القائمة الإلكترونية ورمز QR" : "Online menu and QR"}
      description={ar ? "انشر قائمة خفيفة للزبائن وحوّل الطلب إلى واتساب للمراجعة والتأكيد." : "Publish a lightweight customer menu and hand the request to WhatsApp for review and confirmation."}
      actions={<QrCode className="h-5 w-5 text-primary" />}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4 rounded-md border p-4">
            <div><Label>{ar ? "تفعيل القائمة العامة" : "Enable public menu"}</Label><p className="mt-1 text-sm text-muted-foreground">{ar ? "يجب إدخال رقم واتساب قبل التفعيل." : "A WhatsApp number is required before publishing."}</p></div>
            <Switch checked={draft.enabled} onCheckedChange={(enabled) => patch({ enabled })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ar ? "رابط المتجر" : "Store slug"}>
              <Input dir="ltr" value={draft.slug} disabled={Boolean(draft.publishedAt)} maxLength={48} placeholder="my-store" onChange={(e) => patch({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })} />
            </Field>
            <Field label={ar ? "رقم واتساب الدولي" : "International WhatsApp number"}>
              <Input dir="ltr" inputMode="tel" value={draft.whatsappNumber ?? ""} placeholder="970599123456" onChange={(e) => patch({ whatsappNumber: e.target.value.replace(/\D/g, "").slice(0, 15) })} />
            </Field>
            <Field label={ar ? "اللغة الافتراضية" : "Default language"}>
              <Select value={draft.defaultLocale} onValueChange={(value) => patch({ defaultLocale: value as "ar" | "en" })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ar">العربية</SelectItem><SelectItem value="en">English</SelectItem></SelectContent></Select>
            </Field>
            <Field label={ar ? "حالة التوفر" : "Availability"}>
              <Select value={draft.availabilityOverride} onValueChange={(value) => patch({ availabilityOverride: value as StoreOnlineMenu["availabilityOverride"] })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="schedule">{ar ? "حسب الجدول" : "Follow schedule"}</SelectItem><SelectItem value="open">{ar ? "مفتوح مؤقتاً" : "Force open"}</SelectItem><SelectItem value="closed">{ar ? "مغلق مؤقتاً" : "Force closed"}</SelectItem></SelectContent></Select>
            </Field>
          </div>
          <div><Label>{ar ? "طرق الاستلام" : "Service modes"}</Label><div className="mt-3 flex flex-wrap gap-4">{(["pickup", "delivery", "dine_in"] as const).map((mode) => <label key={mode} className="flex items-center gap-2 text-sm"><Checkbox checked={draft.serviceModes.includes(mode)} onCheckedChange={(value) => toggleMode(mode, value === true)} />{{ pickup: ar ? "استلام" : "Pickup", delivery: ar ? "توصيل" : "Delivery", dine_in: ar ? "داخل المحل" : "Dine in" }[mode]}</label>)}</div></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ar ? "ملاحظة القائمة بالعربية" : "Arabic menu note"}><Textarea dir="rtl" rows={2} value={draft.menuNoteAr ?? ""} onChange={(e) => patch({ menuNoteAr: e.target.value })} /></Field>
            <Field label={ar ? "ملاحظة القائمة بالإنجليزية" : "English menu note"}><Textarea dir="ltr" rows={2} value={draft.menuNote ?? ""} onChange={(e) => patch({ menuNote: e.target.value })} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ar ? "تعليمات الطلب بالعربية" : "Arabic ordering instructions"}><Textarea dir="rtl" rows={2} value={draft.orderingNoteAr ?? ""} onChange={(e) => patch({ orderingNoteAr: e.target.value })} /></Field>
            <Field label={ar ? "تعليمات الطلب بالإنجليزية" : "English ordering instructions"}><Textarea dir="ltr" rows={2} value={draft.orderingNote ?? ""} onChange={(e) => patch({ orderingNote: e.target.value })} /></Field>
          </div>
          <ScheduleEditor ar={ar} schedule={draft.schedule} onChange={(schedule) => patch({ schedule })} />
          <Button onClick={() => save.mutate()} disabled={save.isPending || !draft.slug || (draft.enabled && !draft.whatsappNumber)}>{ar ? "حفظ إعدادات القائمة" : "Save online menu"}</Button>
        </div>
        <div className="space-y-4 rounded-md border bg-muted/30 p-4">
          <div className="aspect-square overflow-hidden rounded-md bg-white p-3">{qr ? <img src={qr} alt={ar ? "رمز القائمة" : "Menu QR code"} className="h-full w-full" /> : null}</div>
          <Field label={ar ? "رقم الطاولة (اختياري)" : "Table code (optional)"}><Input dir="ltr" value={table} maxLength={20} placeholder="T1" onChange={(e) => setTable(e.target.value)} /></Field>
          <p className="break-all text-xs text-muted-foreground" dir="ltr">{qrUrl}</p>
          <div className="flex gap-2">{qr ? <Button variant="outline" size="icon" asChild><a href={qr} download={`menu-${draft.slug}${table ? `-${table}` : ""}.png`} title={ar ? "تنزيل" : "Download"}><Download className="h-4 w-4" /></a></Button> : <Button variant="outline" size="icon" disabled><Download className="h-4 w-4" /></Button>}{draft.enabled && draft.publicUrl ? <Button variant="outline" className="flex-1" asChild><a href={draft.publicUrl} target="_blank" rel="noreferrer"><ExternalLink className="me-2 h-4 w-4" />{ar ? "فتح القائمة" : "Open menu"}</a></Button> : <Button variant="outline" className="flex-1" disabled><ExternalLink className="me-2 h-4 w-4" />{ar ? "فتح القائمة" : "Open menu"}</Button>}</div>
          <p className="text-xs leading-5 text-muted-foreground">{ar ? "إرسال الطلب عبر واتساب لا يؤكده تلقائياً؛ يجب أن يرد المتجر بالتأكيد." : "A WhatsApp handoff does not confirm the order; the store must reply with confirmation."}</p>
        </div>
      </div>
    </SettingsSection>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <div className="space-y-2"><Label>{label}</Label>{children}</div>; }

type Schedule = StoreOnlineMenu["schedule"];
function ScheduleEditor({ ar, schedule, onChange }: { ar: boolean; schedule: Schedule; onChange: (value: Schedule) => void }) {
  const dayNames = ar ? ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"] : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  return <div className="rounded-md border p-4"><Label>{ar ? "ساعات الطلب" : "Ordering hours"}</Label><div className="mt-4 space-y-4">{DAYS.map((day, index) => {
    const intervals = schedule[day] ?? [];
    const enabled = intervals.length > 0;
    return <div key={day} className="border-b pb-4 last:border-0 last:pb-0"><div className="mb-2 flex items-center justify-between"><label className="flex items-center gap-2 text-sm font-medium"><Checkbox checked={enabled} onCheckedChange={(checked) => onChange({ ...schedule, [day]: checked ? [{ open: "09:00", close: "22:00" }] : [] })} />{dayNames[index]}</label><span className="text-xs text-muted-foreground">{enabled ? (ar ? "مفتوح" : "Open") : (ar ? "مغلق" : "Closed")}</span></div>{enabled ? <div className="space-y-2">{intervals.map((interval, intervalIndex) => <div key={`${day}-${intervalIndex}`} className="grid grid-cols-[1fr_1fr_36px] gap-2"><Input type="time" value={interval.open} onChange={(e) => onChange({ ...schedule, [day]: intervals.map((item, i) => i === intervalIndex ? { ...item, open: e.target.value } : item) })} /><Input type="time" value={interval.close} onChange={(e) => onChange({ ...schedule, [day]: intervals.map((item, i) => i === intervalIndex ? { ...item, close: e.target.value } : item) })} /><Button type="button" size="icon" variant="ghost" disabled={intervals.length === 1} onClick={() => onChange({ ...schedule, [day]: intervals.filter((_, i) => i !== intervalIndex) })}><Trash2 className="h-4 w-4" /></Button></div>)}{intervals.length < 4 ? <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ...schedule, [day]: [...intervals, { open: "09:00", close: "17:00" }] })}><Plus className="me-2 h-4 w-4" />{ar ? "فترة أخرى" : "Add interval"}</Button> : null}</div> : null}</div>;
  })}</div></div>;
}
