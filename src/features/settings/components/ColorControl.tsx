import { useEffect, useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { hslStringToHex } from "./themeColors";

export function ColorControl({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const id = useId();
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : hslStringToHex(value);
  const [hexDraft, setHexDraft] = useState(hex);

  useEffect(() => setHexDraft(hex), [hex]);

  const commitHex = (next: string) => {
    const normalized = next.startsWith("#") ? next : `#${next}`;
    setHexDraft(normalized);
    if (/^#[0-9a-fA-F]{6}$/.test(normalized)) onChange(normalized);
  };

  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Label htmlFor={id} className="text-base leading-snug">{label}</Label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="color"
          value={hex}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-12 shrink-0 rounded-md border bg-transparent cursor-pointer"
          aria-label={label}
        />
        <Input
          value={hexDraft}
          onChange={(event) => commitHex(event.target.value)}
          onBlur={() => setHexDraft(hex)}
          dir="ltr"
          maxLength={7}
          spellCheck={false}
          aria-label={`${label} hex`}
          className="min-h-11 min-w-0 font-mono text-base uppercase"
        />
      </div>
    </div>
  );
}
