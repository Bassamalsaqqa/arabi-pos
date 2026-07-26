import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ClipboardList, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/services/api";
import { formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import { normalizeNumericInput } from "@/utils/numbers";
import type { StockCount } from "@/types";
import { useAuth } from "@/app/AuthProvider";

export default function StockCountsPage() {
  const { locale } = useI18n(); const ar = locale === "ar"; const qc = useQueryClient();
  const { abilities } = useAuth();
  const canAdjust = abilities.includes("*") || abilities.includes("inventory.adjust");
  const { data: counts = [] } = useQuery({ queryKey: ["stock-counts"], queryFn: api.stockCounts.list });
  const { data: products = [] } = useQuery({ queryKey: ["products", "stock-counts"], queryFn: () => api.products.list({ active: "active" }) });
  const [selected, setSelected] = useState<StockCount | null>(null);
  const [scanCode, setScanCode] = useState("");
  const current = counts.find((row) => row.id === selected?.id) ?? selected;
  const [name, setName] = useState(""); const [type, setType] = useState<"full" | "cycle">("full"); const [productIds, setProductIds] = useState<string[]>([]);
  const refresh = (count: StockCount) => { qc.setQueryData<StockCount[]>(["stock-counts"], (old = []) => [count, ...old.filter((row) => row.id !== count.id)]); setSelected(count); };
  const create = useMutation({ mutationFn: () => api.stockCounts.create({ name, type, productIds }), onSuccess: (count) => { refresh(count); setName(""); toast.success(ar ? "بدأ الجرد" : "Count started"); } });
  const update = useMutation({ mutationFn: ({ itemId, value }: { itemId: string; value: number }) => api.stockCounts.updateItem(current!.id, itemId, value), onSuccess: refresh });
  const submit = useMutation({ mutationFn: () => api.stockCounts.submit(current!.id), onSuccess: refresh });
  const approve = useMutation({ mutationFn: () => api.stockCounts.approve(current!.id), onSuccess: (count) => { refresh(count); qc.invalidateQueries({ queryKey: ["products"] }); } });
  const cancel = useMutation({ mutationFn: () => api.stockCounts.cancel(current!.id), onSuccess: refresh });
  const tracked = useMemo(() => products.filter((p) => p.trackStock), [products]);

  return (
    <PageContainer>
      <PageHeader title={ar ? "جرد المخزون" : "Stock counts"} subtitle={ar ? "عد فعلي، مراجعة الفروقات، ثم ترحيل مصحح ومدقق." : "Physical count, variance review, then controlled ledger posting."} />
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          {canAdjust && <div className="surface-panel p-4 space-y-3">
            <h2 className="font-semibold flex items-center gap-2"><Plus className="h-4 w-4" />{ar ? "جرد جديد" : "New count"}</h2>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={ar ? "اسم الجرد" : "Count name"} />
            <Select value={type} onValueChange={(value) => setType(value as "full" | "cycle")}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="full">{ar ? "جرد كامل" : "Full count"}</SelectItem><SelectItem value="cycle">{ar ? "جرد دوري" : "Cycle count"}</SelectItem></SelectContent></Select>
            {type === "cycle" && <div className="max-h-40 overflow-y-auto border p-2 space-y-1">{tracked.map((p) => <label key={p.id} className="flex gap-2 text-sm p-1"><input type="checkbox" checked={productIds.includes(p.id)} onChange={(e) => setProductIds(e.target.checked ? [...productIds, p.id] : productIds.filter((id) => id !== p.id))} />{p.name}</label>)}</div>}
            <Button className="w-full" disabled={!name.trim() || (type === "cycle" && !productIds.length) || create.isPending} onClick={() => create.mutate()}>{ar ? "بدء الجرد" : "Start count"}</Button>
          </div>}
          <div className="surface-panel overflow-hidden">{counts.map((count) => <button key={count.id} onClick={() => setSelected(count)} className="w-full border-b p-3 text-start hover:bg-muted/40"><div className="flex justify-between gap-2"><span className="font-medium">{count.name}</span><Badge variant="secondary">{statusLabel(count.status, ar)}</Badge></div><div className="text-xs text-muted-foreground num">{formatDateTime(count.createdAt, locale)}</div></button>)}</div>
        </div>
        <div className="surface-panel min-h-[420px] overflow-hidden">
          {!current ? <div className="grid place-items-center h-full py-20 text-muted-foreground"><ClipboardList className="h-10 w-10 mb-3" />{ar ? "اختر عملية جرد" : "Select a stock count"}</div> : <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4"><div><h2 className="font-bold">{current.name}</h2><p className="text-xs text-muted-foreground">{current.type === "full" ? (ar ? "كامل" : "Full") : (ar ? "دوري" : "Cycle")} · {formatNumber(current.items.length, locale)}</p></div><div className="flex gap-2">{current.status === "counting" && <>{canAdjust && <Button variant="outline" onClick={() => cancel.mutate()}><X className="h-4 w-4" /></Button>}<Button disabled={current.items.some((i) => i.countedQuantity === undefined)} onClick={() => submit.mutate()}>{ar ? "إرسال للمراجعة" : "Review variances"}</Button></>}{current.status === "review" && canAdjust && <Button onClick={() => approve.mutate()}><Check className="me-2 h-4 w-4" />{ar ? "اعتماد وترحيل" : "Approve and post"}</Button>}</div></div>
            {current.status === "counting" && <div className="border-b p-3"><Input autoFocus value={scanCode} onChange={(e) => setScanCode(e.target.value)} placeholder={ar ? "امسح الباركود أو أدخل SKU ثم Enter" : "Scan barcode or enter SKU, then press Enter"} dir="ltr" onKeyDown={(event) => { if (event.key !== "Enter") return; const code = scanCode.trim().toLowerCase(); const item = current.items.find((row) => row.barcode?.toLowerCase() === code || row.sku?.toLowerCase() === code); if (!item) { toast.error(ar ? "الصنف غير موجود في هذا الجرد" : "Item is not in this count"); return; } update.mutate({ itemId: item.id, value: (item.countedQuantity ?? 0) + 1 }); setScanCode(""); }} /></div>}
            <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-sm"><thead className="border-b text-muted-foreground"><tr><th className="p-3 text-start">{ar ? "المنتج" : "Product"}</th><th className="p-3 text-end">{ar ? "المتوقع" : "Expected"}</th><th className="p-3 text-end">{ar ? "الفعلي" : "Counted"}</th><th className="p-3 text-end">{ar ? "الفرق" : "Variance"}</th></tr></thead><tbody className="divide-y">{current.items.map((item) => <tr key={item.id}><td className="p-3"><div className="font-medium">{item.productName}</div><div className="text-xs text-muted-foreground num">{item.sku || item.barcode}</div></td><td className="p-3 text-end num">{formatNumber(item.expectedQuantity, locale)}</td><td className="p-3 text-end">{current.status === "counting" ? <CountInput value={item.countedQuantity} onCommit={(value) => update.mutate({ itemId: item.id, value })} /> : <span className="num">{formatNumber(item.countedQuantity ?? 0, locale)}</span>}</td><td className={`p-3 text-end num ${(item.variance ?? 0) !== 0 ? "font-bold text-destructive" : ""}`}>{formatNumber(item.variance ?? 0, locale)}</td></tr>)}</tbody></table></div>
          </>}
        </div>
      </div>
    </PageContainer>
  );
}

function CountInput({ value, onCommit }: { value?: number; onCommit: (value: number) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  return <Input className="ms-auto w-28 text-end num" inputMode="decimal" value={text} onChange={(e) => setText(normalizeNumericInput(e.target.value))} onBlur={() => { const value = Number(text); if (text !== "" && Number.isFinite(value) && value >= 0) onCommit(value); }} />;
}
function statusLabel(status: StockCount["status"], ar: boolean) {
  return ({ counting: ar ? "قيد العد" : "Counting", review: ar ? "مراجعة" : "Review", approved: ar ? "معتمد" : "Approved", cancelled: ar ? "ملغي" : "Cancelled" })[status];
}
