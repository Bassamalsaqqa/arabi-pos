import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { ModifierGroup, OrderItemModifier, Product } from "@/types";
import { catalogName } from "@/utils/catalog";

interface ModifierDialogProps {
  product: Product | null;
  groups: ModifierGroup[];
  onClose: () => void;
  onConfirm: (modifiers: OrderItemModifier[]) => void;
}

export function ModifierDialog({ product, groups, onClose, onConfirm }: ModifierDialogProps) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const productGroups = useMemo(
    () => (product ? groups.filter((group) => product.modifierGroupIds.includes(group.id)) : []),
    [product, groups],
  );
  const [selected, setSelected] = useState<Record<string, string[]>>({});

  useEffect(() => {
    setSelected(Object.fromEntries(productGroups.map((group) => [group.id, []])));
  }, [product?.id, productGroups]);

  const toggle = (group: ModifierGroup, optionId: string) => {
    setSelected((prev) => {
      const current = prev[group.id] ?? [];
      if (group.selectionType === "single") return { ...prev, [group.id]: [optionId] };
      if (current.includes(optionId)) return { ...prev, [group.id]: current.filter((id) => id !== optionId) };
      const max = group.maxSelect ?? 99;
      if (current.length >= max) return prev;
      return { ...prev, [group.id]: [...current, optionId] };
    });
  };

  const valid = productGroups.every((group) => {
    const current = selected[group.id] ?? [];
    return !group.required || current.length >= (group.minSelect ?? 1);
  });

  const handleConfirm = () => {
    const modifiers: OrderItemModifier[] = [];
    for (const group of productGroups) {
      for (const optionId of selected[group.id] ?? []) {
        const option = group.options.find((item) => item.id === optionId);
        if (option) {
          modifiers.push({ groupId: group.id, optionId: option.id, name: option.name, nameAr: option.nameAr, priceDelta: option.priceDelta });
        }
      }
    }
    onConfirm(modifiers);
  };

  return (
    <Dialog open={!!product} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{product ? catalogName(product, locale) : ""}</DialogTitle>
        </DialogHeader>
        <div className="space-y-5 max-h-[60vh] overflow-y-auto scroll-soft">
          {productGroups.map((group) => (
            <div key={group.id}>
              <div className="flex items-center justify-between mb-2">
                <div className="font-semibold">{catalogName(group, locale)}</div>
                <div className="text-xs text-muted-foreground">
                  {group.required ? t("common.required") : t("common.optional")} • {group.selectionType === "single" ? t("modifiers.single") : t("modifiers.multiple")}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {group.options.map((option) => {
                  const isSelected = (selected[group.id] ?? []).includes(option.id);
                  return (
                    <button
                      key={option.id}
                      onClick={() => toggle(group, option.id)}
                      className={`p-3 rounded-xl border text-start transition-all ${
                        isSelected ? "border-primary bg-primary-soft" : "hover:border-primary/40"
                      }`}
                    >
                      <div className="font-medium text-sm">{catalogName(option, locale)}</div>
                      {option.priceDelta !== 0 && (
                        <div className="text-xs text-muted-foreground num mt-0.5">+ {money(option.priceDelta)}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button onClick={handleConfirm} disabled={!valid}>{t("pos.addToCart")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
