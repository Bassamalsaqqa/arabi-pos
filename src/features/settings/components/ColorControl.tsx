import { useEffect, useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import type { StoreSettings } from "@/types";
import { ensureReadableThemeText } from "@/utils/theme";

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
  const hex = hslStringToHex(value);
  const [hexDraft, setHexDraft] = useState(hex);

  useEffect(() => setHexDraft(hex), [hex]);

  const commitHex = (next: string) => {
    const normalized = next.startsWith("#") ? next : `#${next}`;
    setHexDraft(normalized);
    if (/^#[0-9a-fA-F]{6}$/.test(normalized)) onChange(normalized);
  };

  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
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
          className="min-h-11 min-w-0 font-mono text-sm uppercase"
        />
      </div>
    </div>
  );
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

function hslStringToHex(hsl: string): string {
  const match = hsl.match(/(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%/);
  if (!match) return "#000000";
  return hslToHex(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function hexToThemePatch(hex: string, field: keyof StoreSettings["appearance"]): Partial<StoreSettings["appearance"]> {
  const { h, s, l } = hexToHsl(hex);
  const main = `${h} ${s}% ${l}%`;
  if (field === "primary") {
    return {
      primary: main,
      primaryGlow: `${h} ${s}% ${Math.min(95, l + 10)}%`,
      primarySoft: `${h} ${Math.max(40, s - 6)}% 94%`,
    };
  }
  if (field === "accent") {
    return {
      accent: main,
      accentForeground: ensureReadableThemeText(main, "0 0% 100%"),
      accentSoft: `${h} ${Math.max(35, s - 10)}% ${Math.min(96, l + 35)}%`,
    };
  }
  if (field === "sidebarBackground") {
    return {
      sidebarBackground: main,
      sidebarActiveBackground: `${h} ${Math.max(18, s - 6)}% ${Math.min(30, l + 6)}%`,
    };
  }
  return { [field]: main };
}
