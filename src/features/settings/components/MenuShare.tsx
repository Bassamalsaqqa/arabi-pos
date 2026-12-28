import { useEffect, useRef, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import type { StoreOnlineMenu } from "@/types";
import { safeTableCode } from "@/utils/menuContact";
import { toWesternDigits } from "@/utils/digits";
import { Field } from "./SettingsControls";

export function MenuShare({ saved, focus }: { saved: StoreOnlineMenu; focus: boolean }) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (focus) heading.current?.focus(); }, [focus]);
  const [table, setTable] = useState("");
  const [image, setImage] = useState<{ url: string; src?: string }>();
  const [attempt, retry] = useState(0);
  const dineIn = saved.serviceModes.includes("dine_in");
  const code = dineIn ? safeTableCode(table) : undefined;
  const invalid = dineIn && !!table.trim() && !code;
  const url = invalid ? "" : saved.publicUrl + (code ? "?table=" + code : "");

  useEffect(() => {
    if (!url) return;
    let active = true;
    const task = window.setTimeout(() => {
      void import("qrcode").then(({ default: QRCode }) =>
        QRCode.toDataURL(url, { width: 768, margin: 4, errorCorrectionLevel: "M" })
      ).then(src => { if (active) setImage({ url, src }); })
        .catch(() => { if (active) setImage({ url }); });
    }, 120);
    return () => { active = false; window.clearTimeout(task); };
  }, [url, attempt]);

  return <section className="surface-panel min-w-0 space-y-4 p-4 sm:p-6">
    <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-lg font-semibold">{t("menu.share")}</h2>
    {dineIn && <Field label={t("menu.table")} hint={t("menu.tableHint")}>{id =>
      <Input id={id} dir="ltr" aria-invalid={invalid} aria-describedby={invalid ? "table-error" : id + "-hint"} value={table} placeholder="T-12" onChange={e => setTable(toWesternDigits(e.target.value))} />
    }</Field>}
    {invalid ? <p id="table-error" role="alert" className="text-sm text-destructive">{t("menu.invalidTable")}</p> : <>
      <p dir="ltr" className="break-all text-sm">{url}</p>
      {image?.url !== url ? <p role="status" className="text-sm">{t("common.loading")}</p> :
        image.src ? <>
          <img className="mx-auto size-44" width="176" height="176" src={image.src} alt={t("menu.qr")} />
          <Button asChild className="w-full whitespace-normal">
            <a download={`menu-${saved.slug}${code ? "-" + code : ""}.png`} href={image.src}>
              <Download />{t("menu.download")}
            </a>
          </Button>
        </> : <div role="alert">
          <p>{t("menu.qrError")}</p>
          <Button variant="outline" onClick={() => { setImage(undefined); retry(n => n + 1); }}>{t("common.retry")}</Button>
        </div>}
      <Button variant="outline" asChild className="w-full whitespace-normal">
        <a href={url} target="_blank" rel="noreferrer"><ExternalLink />{t("menu.visit")}</a>
      </Button>
    </>}
  </section>;
}
