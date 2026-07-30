import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Pencil, Plus, Send, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { InventoryTransfer, Product, Store } from "@/types";
import { normalizeNumericInput } from "@/utils/numbers";

type DraftLine = { productId: string; quantity: string };

export default function InventoryTransfersPage() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const { abilities } = useAuth();
  const canAdjust = abilities.includes("*") || abilities.includes("inventory.adjust");
  const queryClient = useQueryClient();
  const { data: transfers = [] } = useQuery({ queryKey: ["inventory-transfers"], queryFn: api.inventoryTransfers.list });
  const { data: products = [] } = useQuery({ queryKey: ["products", "transfers"], queryFn: () => api.products.list({ active: "active" }) });
  const { data: stores = [] } = useQuery({ queryKey: ["auth-stores"], queryFn: api.auth.listMyStores });
  const [selectedId, setSelectedId] = useState<string>();
  const [editing, setEditing] = useState<InventoryTransfer | "new">();
  const [receiving, setReceiving] = useState<InventoryTransfer>();
  const selected = transfers.find((row) => row.id === selectedId);

  const refresh = (transfer: InventoryTransfer) => {
    queryClient.setQueryData<InventoryTransfer[]>(["inventory-transfers"], (old = []) => [
      transfer,
      ...old.filter((row) => row.id !== transfer.id),
    ]);
    setSelectedId(transfer.id);
  };
  const send = useMutation({
    mutationFn: api.inventoryTransfers.send,
    onSuccess: (transfer) => {
      refresh(transfer);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      toast.success(ar ? "تم إرسال المخزون للفرع" : "Stock sent to destination");
    },
  });
  const cancel = useMutation({ mutationFn: api.inventoryTransfers.cancel, onSuccess: refresh });

  return (
    <PageContainer>
      <PageHeader
        title={ar ? "تحويلات المخزون" : "Inventory transfers"}
        subtitle={ar ? "تتبع المخزون من الفرع المصدر وحتى استلامه في الفرع الوجهة." : "Track stock from source dispatch through destination receipt."}
        actions={canAdjust && stores.length > 1 ? <Button onClick={() => setEditing("new")}><Plus className="me-2 h-4 w-4" />{ar ? "تحويل جديد" : "New transfer"}</Button> : undefined}
      />
      {stores.length < 2 && (
        <div className="mb-4 border border-warning/40 bg-warning/10 p-3 text-sm">
          {ar ? "يلزم وجود فرعين متاحين على الأقل لإنشاء تحويل." : "At least two accessible branches are required to create a transfer."}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[350px_1fr]">
        <div className="surface-panel overflow-hidden">
          {transfers.length === 0 && <div className="p-8 text-center text-muted-foreground">{ar ? "لا توجد تحويلات" : "No inventory transfers"}</div>}
          {transfers.map((transfer) => (
            <button key={transfer.id} onClick={() => setSelectedId(transfer.id)} className={`w-full border-b p-3 text-start hover:bg-muted/40 ${selectedId === transfer.id ? "bg-muted/50" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold num">{transfer.transferNumber}</span>
                <Badge variant={transfer.direction === "inbound" ? "default" : "secondary"}>{directionLabel(transfer.direction, ar)}</Badge>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-sm">
                <span className="truncate">{transfer.sourceStoreName} <span aria-hidden>→</span> {transfer.destinationStoreName}</span>
                <Badge variant="outline">{statusLabel(transfer.status, ar)}</Badge>
              </div>
              <div className="text-xs text-muted-foreground num">{formatDateTime(transfer.createdAt, locale)}</div>
            </button>
          ))}
        </div>
        <div className="surface-panel min-h-[480px] overflow-hidden">
          {!selected ? (
            <div className="grid min-h-[480px] place-items-center text-muted-foreground">
              <div className="text-center"><ArrowLeftRight className="mx-auto mb-3 h-10 w-10" />{ar ? "اختر تحويلاً" : "Select a transfer"}</div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
                <div>
                  <div className="flex items-center gap-2"><h2 className="text-lg font-bold num">{selected.transferNumber}</h2><Badge>{statusLabel(selected.status, ar)}</Badge></div>
                  <p className="text-sm text-muted-foreground">{selected.sourceStoreName} <span aria-hidden>→</span> {selected.destinationStoreName}</p>
                </div>
                {canAdjust && <div className="flex flex-wrap gap-2">
                  {selected.direction === "outbound" && selected.status === "draft" && (
                    <>
                      <Button variant="outline" onClick={() => setEditing(selected)}><Pencil className="me-2 h-4 w-4" />{ar ? "تعديل" : "Edit"}</Button>
                      <Button disabled={selected.items.some((row) => !row.destinationMatched) || send.isPending} onClick={() => send.mutate(selected.id)}><Send className="me-2 h-4 w-4" />{ar ? "إرسال" : "Send stock"}</Button>
                      <Button variant="outline" onClick={() => cancel.mutate(selected.id)}><X className="me-2 h-4 w-4" />{ar ? "إلغاء" : "Cancel"}</Button>
                    </>
                  )}
                  {selected.direction === "inbound" && ["sent", "partially_received"].includes(selected.status) && (
                    <Button onClick={() => setReceiving(selected)}><ArrowDownToLine className="me-2 h-4 w-4" />{ar ? "استلام مخزون" : "Receive stock"}</Button>
                  )}
                </div>}
              </div>
              {selected.items.some((row) => !row.destinationMatched) && (
                <div className="border-b border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                  {ar ? "لا يمكن الإرسال: بعض المنتجات لا تملك رمز SKU أو باركود مطابقاً وفعالاً في الفرع الوجهة." : "Dispatch blocked: some products have no active matching SKU or barcode at the destination."}
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="border-b text-muted-foreground"><tr>
                    <th className="p-3 text-start">{ar ? "المنتج" : "Product"}</th>
                    <th className="p-3 text-end">{ar ? "المطلوب" : "Requested"}</th>
                    <th className="p-3 text-end">{ar ? "المرسل" : "Sent"}</th>
                    <th className="p-3 text-end">{ar ? "المستلم" : "Received"}</th>
                    <th className="p-3 text-end">{ar ? "قيد النقل" : "In transit"}</th>
                    <th className="p-3 text-center">{ar ? "مطابقة الوجهة" : "Destination match"}</th>
                  </tr></thead>
                  <tbody className="divide-y">{selected.items.map((item) => (
                    <tr key={item.id}>
                      <td className="p-3"><div className="font-medium">{item.productName}</div><div className="text-xs text-muted-foreground num">{item.sku || item.barcode || "—"}</div></td>
                      <NumberCell value={item.requestedQuantity} locale={locale} />
                      <NumberCell value={item.sentQuantity} locale={locale} />
                      <NumberCell value={item.receivedQuantity} locale={locale} />
                      <NumberCell value={Math.max(0, item.sentQuantity - item.receivedQuantity)} locale={locale} strong />
                      <td className="p-3 text-center"><Badge variant={item.destinationMatched ? "secondary" : "destructive"}>{item.destinationMatched ? (ar ? "مطابق" : "Matched") : (ar ? "غير مطابق" : "Missing")}</Badge></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {selected.note && <div className="border-t p-4 text-sm"><span className="text-muted-foreground">{ar ? "ملاحظة: " : "Note: "}</span>{selected.note}</div>}
            </>
          )}
        </div>
      </div>
      {editing && <DraftDialog initial={editing === "new" ? undefined : editing} stores={stores} products={products} ar={ar} onClose={() => setEditing(undefined)} onSaved={(transfer) => { refresh(transfer); setEditing(undefined); }} />}
      {receiving && <ReceiveDialog transfer={receiving} ar={ar} onClose={() => setReceiving(undefined)} onSaved={(transfer) => { refresh(transfer); setReceiving(undefined); queryClient.invalidateQueries({ queryKey: ["products"] }); }} />}
    </PageContainer>
  );
}

function DraftDialog({ initial, stores, products, ar, onClose, onSaved }: { initial?: InventoryTransfer; stores: Store[]; products: Product[]; ar: boolean; onClose: () => void; onSaved: (transfer: InventoryTransfer) => void }) {
  const sourceId = initial?.sourceStoreId ?? products[0]?.storeId;
  const destinations = stores.filter((store) => store.id !== sourceId);
  const [destinationStoreId, setDestinationStoreId] = useState(initial?.destinationStoreId ?? destinations[0]?.id ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [lines, setLines] = useState<DraftLine[]>(initial?.items.map((row) => ({ productId: row.sourceProductId, quantity: String(row.requestedQuantity) })) ?? [{ productId: products[0]?.id ?? "", quantity: "1" }]);
  const mutation = useMutation({
    mutationFn: () => {
      const data = { destinationStoreId, note: note || undefined, items: lines.map((row) => ({ productId: row.productId, quantity: Number(row.quantity) })) };
      return initial ? api.inventoryTransfers.update(initial.id, data) : api.inventoryTransfers.create(data);
    },
    onSuccess: (transfer) => {
      toast.success(ar ? "تم حفظ مسودة التحويل" : "Transfer draft saved");
      onSaved(transfer);
    },
  });
  const valid = destinationStoreId && lines.length > 0 && lines.every((row) => row.productId && Number(row.quantity) > 0) && new Set(lines.map((row) => row.productId)).size === lines.length;
  const patch = (index: number, change: Partial<DraftLine>) => setLines((old) => old.map((row, i) => i === index ? { ...row, ...change } : row));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>{ar ? "مسودة تحويل مخزون" : "Inventory transfer draft"}</DialogTitle></DialogHeader>
        <Field label={ar ? "الفرع الوجهة" : "Destination branch"}>
          <Select value={destinationStoreId} onValueChange={setDestinationStoreId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{destinations.map((store) => <SelectItem key={store.id} value={store.id}>{store.name}</SelectItem>)}</SelectContent></Select>
        </Field>
        <div className="max-h-[42vh] space-y-2 overflow-y-auto">{lines.map((line, index) => (
          <div key={index} className="grid gap-2 border p-2 sm:grid-cols-[1fr_130px_40px]">
            <Select value={line.productId} onValueChange={(productId) => patch(index, { productId })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{products.filter((product) => product.trackStock).map((product) => <SelectItem key={product.id} value={product.id}>{product.name} · <span className="num">{product.sku || product.barcode || "—"}</span></SelectItem>)}</SelectContent></Select>
            <Numeric value={line.quantity} onChange={(quantity) => patch(index, { quantity })} placeholder={ar ? "الكمية" : "Quantity"} />
            <Button size="icon" variant="ghost" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, i) => i !== index))}><X className="h-4 w-4" /></Button>
          </div>
        ))}</div>
        <Button variant="outline" onClick={() => setLines([...lines, { productId: "", quantity: "1" }])}><Plus className="me-2 h-4 w-4" />{ar ? "إضافة منتج" : "Add product"}</Button>
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder={ar ? "ملاحظة التحويل" : "Transfer note"} />
        <DialogFooter><Button variant="outline" onClick={onClose}>{ar ? "إلغاء" : "Cancel"}</Button><Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>{ar ? "حفظ المسودة" : "Save draft"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({ transfer, ar, onClose, onSaved }: { transfer: InventoryTransfer; ar: boolean; onClose: () => void; onSaved: (transfer: InventoryTransfer) => void }) {
  const openItems = useMemo(() => transfer.items.filter((row) => row.receivedQuantity < row.sentQuantity), [transfer]);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const mutation = useMutation({
    mutationFn: () => api.inventoryTransfers.receive(transfer.id, {
      note: note || undefined,
      items: openItems.filter((row) => Number(quantities[row.id] || 0) > 0).map((row) => ({ itemId: row.id, quantity: Number(quantities[row.id]) })),
    }),
    onSuccess: (result) => {
      toast.success(ar ? "تم ترحيل استلام المخزون" : "Stock receipt posted");
      onSaved(result);
    },
  });
  const valid = openItems.some((row) => Number(quantities[row.id] || 0) > 0) && openItems.every((row) => Number(quantities[row.id] || 0) <= row.sentQuantity - row.receivedQuantity);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{ar ? "استلام تحويل" : "Receive transfer"} · <span className="num">{transfer.transferNumber}</span></DialogTitle></DialogHeader>
        <div className="space-y-2">{openItems.map((item) => (
          <div key={item.id} className="flex items-center justify-between gap-3 border p-3">
            <div><div className="font-medium">{item.productName}</div><div className="text-xs text-muted-foreground num">{formatNumber(item.sentQuantity - item.receivedQuantity, "en")} {ar ? "قيد النقل" : "in transit"}</div></div>
            <Numeric className="w-28" value={quantities[item.id] ?? ""} onChange={(value) => setQuantities({ ...quantities, [item.id]: value })} />
          </div>
        ))}</div>
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder={ar ? "ملاحظة الاستلام" : "Receipt note"} />
        <DialogFooter><Button variant="outline" onClick={onClose}>{ar ? "إلغاء" : "Cancel"}</Button><Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>{ar ? "ترحيل الاستلام" : "Post receipt"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Numeric({ value, onChange, placeholder, className = "" }: { value: string; onChange: (value: string) => void; placeholder?: string; className?: string }) {
  return <Input className={`num text-end ${className}`} dir="ltr" inputMode="decimal" value={value} placeholder={placeholder} onChange={(event) => onChange(normalizeNumericInput(event.target.value))} />;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <div className="space-y-1.5"><Label>{label}</Label>{children}</div>; }
function NumberCell({ value, locale, strong }: { value: number; locale: "ar" | "en"; strong?: boolean }) { return <td className={`p-3 text-end num ${strong && value > 0 ? "font-bold text-primary" : ""}`}>{formatNumber(value, locale)}</td>; }
function directionLabel(direction: InventoryTransfer["direction"], ar: boolean) { return direction === "inbound" ? (ar ? "وارد" : "Inbound") : (ar ? "صادر" : "Outbound"); }
function statusLabel(status: InventoryTransfer["status"], ar: boolean) {
  return ({
    draft: ar ? "مسودة" : "Draft",
    sent: ar ? "مرسل" : "Sent",
    partially_received: ar ? "استلام جزئي" : "Partially received",
    received: ar ? "مستلم" : "Received",
    cancelled: ar ? "ملغي" : "Cancelled",
  })[status];
}
