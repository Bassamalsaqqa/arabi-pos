import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { ModifierGroup, OrderItemModifier, Product } from "@/types";
import { catalogName } from "@/utils/catalog";
import { AmountInput } from "@/components/AmountInput";
import { formatQuantity, measuredUnit, readQuantity } from "@/utils/numbers";
import { cents, extendedPrice } from "../utils/cart";

interface ModifierDialogProps {
  product: Product;
  groups: ModifierGroup[];
  onClose: () => void;
  available?: number;
  onConfirm: (modifiers: OrderItemModifier[], quantity: number) => void;
}

const minimum = (group: ModifierGroup) => Math.max(group.required ? 1 : 0, group.minSelect ?? 0);
const maximum = (group: ModifierGroup) => group.selectionType === "single" ? 1 : group.maxSelect ?? group.options.length;

export function ModifierDialog({ product, groups, onClose, onConfirm, available }: ModifierDialogProps) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [draft, setDraft] = useState("");
  const measured = measuredUnit(product.unit);
  const quantity = measured ? readQuantity(draft) : 1;
  const enough = available == null || (quantity ?? 0) <= available;
  const choices = groups.filter(group => product.modifierGroupIds.includes(group.id));
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const toggle = (group: ModifierGroup, id: string) => {
    setSelected(previous => {
      const current = previous[group.id] ?? [];
      const next = current.includes(id) ? current.filter(option => option !== id)
        : group.selectionType === "single" ? [id] : [...current, id];
      return next.length > maximum(group) ? previous : { ...previous, [group.id]: next };
    });
  };

  const modifiers = choices.flatMap(group => group.options
    .filter(option => selected[group.id]?.includes(option.id))
    .map(option => ({ groupId: group.id, optionId: option.id, name: option.name, nameAr: option.nameAr, priceDelta: option.priceDelta })));
  const price = modifiers.reduce((total, option) => total + cents(option.priceDelta), cents(product.price));
  const missing = choices.length !== product.modifierGroupIds.length ||
    choices.some(group => group.options.length < minimum(group));
  const total = quantity && price >= 0 ? extendedPrice(price / 100, quantity) : null;
  const valid = !missing && !!quantity && enough && total != null && Number.isFinite(total) && price >= 0 && choices.every(group => {
    const count = modifiers.filter(option => option.groupId === group.id).length;
    return count >= minimum(group) && count <= maximum(group);
  });

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent data-modifier-options="" className="grid-rows-[auto_minmax(5rem,1fr)_auto]">
        <DialogHeader><DialogTitle>{catalogName(product, locale)}</DialogTitle></DialogHeader>
        <div className="scroll-soft space-y-5 overflow-y-auto p-1">
          {measured && <div className="space-y-1">
            <label htmlFor="measured-quantity" className="font-semibold">{t(product.unit === "kg" ? "pos.quantityKg" : "pos.quantityLiter")}</label>
            <AmountInput autoFocus quantity id="measured-quantity" value={draft} onValueChange={setDraft}
              placeholder="0.125" aria-invalid={!enough} className="text-lg" />
            <p className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
              <bdi>{money(price / 100)} / {t(product.unit === "kg" ? "products.unit.kg" : "products.unit.liter")}</bdi>
              {quantity != null && <bdi className="font-semibold text-foreground">{formatQuantity(quantity, product.unit, locale)}</bdi>}
              {available != null && <span>{t("products.available")} <bdi>{formatQuantity(available, product.unit, locale)}</bdi></span>}
            </p>
            {!enough && <p role="alert" className="text-destructive">{t("pos.insufficient")}</p>}
          </div>}
          {missing && <p role="alert" className="text-destructive">{t("pos.optionsUnavailable")}</p>}
          {choices.map(group => (
            <fieldset key={group.id}>
              <legend className="mb-2 w-full">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{catalogName(group, locale)}</span>
                  <span className="text-sm text-muted-foreground">
                    {minimum(group) ? t("common.required") : t("common.optional")} · {minimum(group) === maximum(group)
                      ? minimum(group) : t("pos.optionRange", { min: minimum(group), max: maximum(group) })}
                  </span>
                </span>
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {group.options.map(option => {
                  const current = selected[group.id] ?? [];
                  const chosen = current.includes(option.id);
                  return (
                    <button type="button" key={option.id} onClick={() => toggle(group, option.id)} aria-pressed={chosen}
                      disabled={!chosen && group.selectionType !== "single" && current.length >= maximum(group)}
                      className="flex min-h-12 items-center gap-2 rounded-xl border px-3 py-2 text-start hover:border-primary/40 disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary-soft">
                      <span className="flex-1 font-medium [overflow-wrap:anywhere]">{catalogName(option, locale)}</span>
                      {option.priceDelta !== 0 && <bdi className="num text-sm">{option.priceDelta > 0 ? "+" : ""}{money(option.priceDelta)}</bdi>}
                      {chosen && <Check aria-hidden className="size-5 text-primary" />}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button size="lg" className="whitespace-normal" disabled={!valid} onClick={() => { if (valid && quantity) onConfirm(modifiers, quantity); }}>
            {t("pos.addToCart")} <bdi aria-live="polite" className="num">{total != null && Number.isFinite(total) ? money(total) : "—"}</bdi>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
