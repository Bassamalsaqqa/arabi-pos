import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, PackageCheck, Pencil, Plus, RotateCcw, Truck, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDate, formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Product, PurchaseOrder } from "@/types";
import { normalizeNumericInput } from "@/utils/numbers";

type DraftLine = { productId: string; quantity: string; unitCost: string };
type ReceiveLine = { itemId: string; accepted: string; damaged: string; rejected: string; backordered: string; unitCost: string };

export default function PurchaseOrdersPage() {
  const { locale } = useI18n(); const ar = locale === "ar"; const money = useMoney(); const qc = useQueryClient();
  const { abilities } = useAuth(); const canAdjust = abilities.includes("*") || abilities.includes("inventory.adjust");
  const { data: orders = [] } = useQuery({ queryKey: ["purchase-orders"], queryFn: api.purchaseOrders.list });
  const { data: suppliers = [] } = useQuery({ queryKey: ["suppliers"], queryFn: api.supplierBills.listSuppliers });
  const { data: products = [] } = useQuery({ queryKey: ["products", "purchase-orders"], queryFn: () => api.products.list({ active: "active" }) });
  const [selectedId, setSelectedId] = useState<string>(); const [editing, setEditing] = useState<PurchaseOrder | "new">();
  const [receiving, setReceiving] = useState<PurchaseOrder>(); const [returning, setReturning] = useState<PurchaseOrder>();
  const selected = orders.find((row) => row.id === selectedId);
  const refresh = (order: PurchaseOrder) => {
    qc.setQueryData<PurchaseOrder[]>(["purchase-orders"], (old = []) => [order, ...old.filter((row) => row.id !== order.id)]);
    setSelectedId(order.id);
  };
  const send = useMutation({ mutationFn: (id: string) => api.purchaseOrders.send(id), onSuccess: refresh });
  const cancel = useMutation({ mutationFn: (id: string) => api.purchaseOrders.cancel(id), onSuccess: refresh });

  return <PageContainer>
    <PageHeader title={ar ? "طلبات الشراء والاستلام" : "Purchase orders & receiving"} subtitle={ar ? "افصل ما تم طلبه عن ما تم استلامه وما تم تسجيله كفاتورة." : "Keep ordered, physically received, and billed quantities independently controlled."} actions={canAdjust ? <Button onClick={() => setEditing("new")}><Plus className="me-2 h-4 w-4" />{ar ? "طلب شراء" : "Purchase order"}</Button> : undefined} />
    <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
      <div className="surface-panel overflow-hidden">
        {orders.length === 0 && <div className="p-8 text-center text-muted-foreground">{ar ? "لا توجد طلبات شراء" : "No purchase orders"}</div>}
        {orders.map((order) => <button key={order.id} onClick={() => setSelectedId(order.id)} className={`w-full border-b p-3 text-start hover:bg-muted/40 ${selectedId === order.id ? "bg-muted/50" : ""}`}>
          <div className="flex items-center justify-between gap-2"><span className="font-semibold num">{order.orderNumber}</span><Badge variant="secondary">{statusLabel(order.status, ar)}</Badge></div>
          <div className="mt-1 flex justify-between gap-2 text-sm"><span>{order.supplierName}</span><span className="num">{money(order.estimatedTotal)}</span></div>
          <div className="text-xs text-muted-foreground num">{formatDateTime(order.createdAt, locale)}</div>
        </button>)}
      </div>
      <div className="surface-panel min-h-[480px] overflow-hidden">
        {!selected ? <div className="grid min-h-[480px] place-items-center text-muted-foreground"><div className="text-center"><PackageCheck className="mx-auto mb-3 h-10 w-10" />{ar ? "اختر طلب شراء" : "Select a purchase order"}</div></div> : <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
            <div><div className="flex items-center gap-2"><h2 className="text-lg font-bold num">{selected.orderNumber}</h2><Badge>{statusLabel(selected.status, ar)}</Badge></div><p className="text-sm text-muted-foreground">{selected.supplierName}{selected.expectedDate ? ` · ${formatDate(selected.expectedDate, locale)}` : ""}</p></div>
            {canAdjust && <div className="flex flex-wrap gap-2">
              {selected.status === "draft" && <><Button variant="outline" onClick={() => setEditing(selected)}><Pencil className="me-2 h-4 w-4" />{ar ? "تعديل" : "Edit"}</Button><Button onClick={() => send.mutate(selected.id)}><ArrowUpRight className="me-2 h-4 w-4" />{ar ? "إرسال للمورد" : "Mark sent"}</Button><Button variant="outline" onClick={() => cancel.mutate(selected.id)}><X className="me-2 h-4 w-4" />{ar ? "إلغاء" : "Cancel"}</Button></>}
              {["sent", "partial"].includes(selected.status) && <Button onClick={() => setReceiving(selected)}><Truck className="me-2 h-4 w-4" />{ar ? "استلام شحنة" : "Receive delivery"}</Button>}
              {selected.items.some((row) => row.acceptedQuantity > row.returnedQuantity) && <Button variant="outline" onClick={() => setReturning(selected)}><RotateCcw className="me-2 h-4 w-4" />{ar ? "إرجاع للمورد" : "Supplier return"}</Button>}
            </div>}
          </div>
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="border-b text-muted-foreground"><tr>
            <th className="p-3 text-start">{ar ? "المنتج" : "Product"}</th><th className="p-3 text-end">{ar ? "المطلوب" : "Ordered"}</th><th className="p-3 text-end">{ar ? "المقبول" : "Accepted"}</th><th className="p-3 text-end">{ar ? "تالف" : "Damaged"}</th><th className="p-3 text-end">{ar ? "مرفوض" : "Rejected"}</th><th className="p-3 text-end">{ar ? "متبقي" : "Outstanding"}</th><th className="p-3 text-end">{ar ? "التكلفة" : "Est. cost"}</th>
          </tr></thead><tbody className="divide-y">{selected.items.map((item) => {
            const outstanding = Math.max(0, item.orderedQuantity - item.acceptedQuantity - item.damagedQuantity - item.rejectedQuantity);
            return <tr key={item.id}><td className="p-3"><div className="font-medium">{item.productName}</div><div className="text-xs text-muted-foreground num">{item.sku}</div></td><N value={item.orderedQuantity} locale={locale} /><N value={item.acceptedQuantity} locale={locale} /><N value={item.damagedQuantity} locale={locale} /><N value={item.rejectedQuantity} locale={locale} /><N value={outstanding} locale={locale} strong={outstanding > 0} /><td className="p-3 text-end num">{money(item.estimatedUnitCost)}</td></tr>;
          })}</tbody></table></div>
          <div className="grid gap-3 border-t p-4 sm:grid-cols-3"><Summary label={ar ? "الشحنات" : "Receipts"} value={formatNumber(selected.receipts.length, locale)} /><Summary label={ar ? "مرتجعات المورد" : "Returns"} value={formatNumber(selected.returns.length, locale)} /><Summary label={ar ? "القيمة التقديرية" : "Estimated total"} value={money(selected.estimatedTotal)} /></div>
        </>}
      </div>
    </div>
    {editing && <DraftDialog initial={editing === "new" ? undefined : editing} products={products} suppliers={suppliers} ar={ar} onClose={() => setEditing(undefined)} onSaved={(order) => { refresh(order); setEditing(undefined); }} />}
    {receiving && <ReceiveDialog order={receiving} ar={ar} onClose={() => setReceiving(undefined)} onSaved={(order) => { refresh(order); setReceiving(undefined); qc.invalidateQueries({ queryKey: ["products"] }); qc.invalidateQueries({ queryKey: ["bills"] }); }} />}
    {returning && <ReturnDialog order={returning} ar={ar} onClose={() => setReturning(undefined)} onSaved={(order) => { refresh(order); setReturning(undefined); qc.invalidateQueries({ queryKey: ["products"] }); }} />}
  </PageContainer>;
}

function DraftDialog({ initial, products, suppliers, ar, onClose, onSaved }: { initial?: PurchaseOrder; products: Product[]; suppliers: { id: string; name: string }[]; ar: boolean; onClose: () => void; onSaved: (order: PurchaseOrder) => void }) {
  const [supplierId, setSupplierId] = useState(initial?.supplierId ?? suppliers[0]?.id ?? ""); const [expectedDate, setExpectedDate] = useState(initial?.expectedDate ?? ""); const [note, setNote] = useState(initial?.note ?? "");
  const [lines, setLines] = useState<DraftLine[]>(initial?.items.map((row) => ({ productId: row.productId, quantity: String(row.orderedQuantity), unitCost: String(row.estimatedUnitCost) })) ?? [{ productId: products[0]?.id ?? "", quantity: "1", unitCost: String(products[0]?.cost ?? 0) }]);
  const mutation = useMutation({ mutationFn: () => { const data = { supplierId, expectedDate: expectedDate || undefined, note: note || undefined, items: lines.map((row) => ({ productId: row.productId, quantity: Number(row.quantity), unitCost: Number(row.unitCost) })) }; return initial ? api.purchaseOrders.update(initial.id, data) : api.purchaseOrders.create(data); }, onSuccess: (order) => { toast.success(ar ? "تم حفظ المسودة" : "Draft saved"); onSaved(order); } });
  const setLine = (index: number, patch: Partial<DraftLine>) => setLines((old) => old.map((row, i) => i === index ? { ...row, ...patch } : row));
  const valid = supplierId && lines.length > 0 && lines.every((row) => row.productId && Number(row.quantity) > 0 && Number(row.unitCost) >= 0) && new Set(lines.map((row) => row.productId)).size === lines.length;
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{ar ? "مسودة طلب شراء" : "Draft purchase order"}</DialogTitle></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2"><Field label={ar ? "المورد" : "Supplier"}><Select value={supplierId} onValueChange={setSupplierId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select></Field><Field label={ar ? "تاريخ الوصول المتوقع" : "Expected date"}><Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} /></Field></div>
    <div className="max-h-[40vh] space-y-2 overflow-y-auto">{lines.map((line, index) => <div key={index} className="grid gap-2 border p-2 sm:grid-cols-[1fr_110px_120px_40px]">
      <Select value={line.productId} onValueChange={(productId) => { const product = products.find((p) => p.id === productId); setLine(index, { productId, unitCost: String(product?.cost ?? 0) }); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select>
      <Numeric value={line.quantity} onChange={(quantity) => setLine(index, { quantity })} placeholder={ar ? "الكمية" : "Qty"} /><Numeric value={line.unitCost} onChange={(unitCost) => setLine(index, { unitCost })} placeholder={ar ? "التكلفة" : "Unit cost"} />
      <Button size="icon" variant="ghost" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, i) => i !== index))}><X className="h-4 w-4" /></Button>
    </div>)}</div>
    <Button variant="outline" onClick={() => setLines([...lines, { productId: "", quantity: "1", unitCost: "0" }])}><Plus className="me-2 h-4 w-4" />{ar ? "إضافة منتج" : "Add product"}</Button>
    <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={ar ? "ملاحظة للمورد" : "Supplier note"} />
    <DialogFooter><Button variant="outline" onClick={onClose}>{ar ? "إلغاء" : "Cancel"}</Button><Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>{ar ? "حفظ المسودة" : "Save draft"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function ReceiveDialog({ order, ar, onClose, onSaved }: { order: PurchaseOrder; ar: boolean; onClose: () => void; onSaved: (order: PurchaseOrder) => void }) {
  const outstanding = order.items.filter((row) => row.acceptedQuantity + row.damagedQuantity + row.rejectedQuantity < row.orderedQuantity);
  const [lines, setLines] = useState<ReceiveLine[]>(outstanding.map((row) => ({ itemId: row.id, accepted: "", damaged: "0", rejected: "0", backordered: "0", unitCost: String(row.estimatedUnitCost) })));
  const [invoice, setInvoice] = useState(""); const [createBill, setCreateBill] = useState(false); const [dueDate, setDueDate] = useState(""); const [note, setNote] = useState("");
  const mutation = useMutation({ mutationFn: () => api.purchaseOrders.receive(order.id, { supplierInvoiceNumber: invoice || undefined, createBill, billDueDate: dueDate || undefined, note: note || undefined, items: lines.filter((row) => totalDisposition(row) > 0).map((row) => ({ itemId: row.itemId, acceptedQuantity: Number(row.accepted || 0), damagedQuantity: Number(row.damaged || 0), rejectedQuantity: Number(row.rejected || 0), backorderedQuantity: Number(row.backordered || 0), unitCost: Number(row.unitCost) })) }), onSuccess: onSaved });
  const patch = (itemId: string, change: Partial<ReceiveLine>) => setLines((old) => old.map((row) => row.itemId === itemId ? { ...row, ...change } : row));
  const valid = lines.some((row) => totalDisposition(row) > 0) && lines.every((row) => {
    const item = order.items.find((line) => line.id === row.itemId)!; const remaining = item.orderedQuantity - item.acceptedQuantity - item.damagedQuantity - item.rejectedQuantity;
    return totalDisposition(row) <= remaining && Number(row.unitCost) >= 0;
  }) && (!createBill || !!invoice.trim());
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent className="max-w-5xl"><DialogHeader><DialogTitle>{ar ? "استلام شحنة" : "Receive delivery"} · <span className="num">{order.orderNumber}</span></DialogTitle></DialogHeader>
    <div className="max-h-[46vh] overflow-auto"><table className="w-full min-w-[800px] text-sm"><thead><tr><th className="p-2 text-start">{ar ? "المنتج" : "Product"}</th>{[ar ? "مقبول" : "Accepted", ar ? "تالف" : "Damaged", ar ? "مرفوض" : "Rejected", ar ? "متأخر" : "Backorder", ar ? "التكلفة" : "Unit cost"].map((x) => <th key={x} className="p-2 text-end">{x}</th>)}</tr></thead><tbody>{lines.map((line) => { const item = order.items.find((row) => row.id === line.itemId)!; return <tr key={line.itemId} className="border-t"><td className="p-2"><div>{item.productName}</div><div className="text-xs text-muted-foreground num">{formatNumber(item.orderedQuantity - item.acceptedQuantity - item.damagedQuantity - item.rejectedQuantity, "en")} {ar ? "متبقي" : "remaining"}</div></td>{(["accepted", "damaged", "rejected", "backordered", "unitCost"] as const).map((key) => <td key={key} className="p-2"><Numeric className="ms-auto w-24" value={line[key]} onChange={(value) => patch(line.itemId, { [key]: value })} /></td>)}</tr>; })}</tbody></table></div>
    <div className="grid gap-3 sm:grid-cols-3"><Field label={ar ? "رقم فاتورة المورد" : "Supplier invoice"}><Input value={invoice} onChange={(e) => setInvoice(e.target.value)} dir="ltr" /></Field><Field label={ar ? "تاريخ استحقاق الفاتورة" : "Bill due date"}><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={!createBill} /></Field><label className="flex items-center gap-2 pt-7"><Checkbox checked={createBill} onCheckedChange={(value) => setCreateBill(value === true)} />{ar ? "إنشاء فاتورة مورد" : "Create supplier bill"}</label></div>
    <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={ar ? "ملاحظة الاستلام" : "Receiving note"} />
    <DialogFooter><Button variant="outline" onClick={onClose}>{ar ? "إلغاء" : "Cancel"}</Button><Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>{ar ? "ترحيل الاستلام" : "Post receipt"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function ReturnDialog({ order, ar, onClose, onSaved }: { order: PurchaseOrder; ar: boolean; onClose: () => void; onSaved: (order: PurchaseOrder) => void }) {
  const available = order.items.filter((row) => row.acceptedQuantity > row.returnedQuantity);
  const [reason, setReason] = useState(""); const [quantities, setQuantities] = useState<Record<string, string>>({});
  const mutation = useMutation({ mutationFn: () => api.purchaseOrders.createReturn(order.id, { reason, items: available.filter((row) => Number(quantities[row.id] || 0) > 0).map((row) => ({ itemId: row.id, quantity: Number(quantities[row.id]) })) }), onSuccess: onSaved });
  const valid = reason.trim() && available.some((row) => Number(quantities[row.id] || 0) > 0) && available.every((row) => Number(quantities[row.id] || 0) <= row.acceptedQuantity - row.returnedQuantity);
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent><DialogHeader><DialogTitle>{ar ? "إرجاع للمورد" : "Supplier return"}</DialogTitle></DialogHeader>
    <Field label={ar ? "سبب الإرجاع" : "Return reason"}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    <div className="space-y-2">{available.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 border p-3"><div><div className="font-medium">{item.productName}</div><div className="text-xs text-muted-foreground num">{formatNumber(item.acceptedQuantity - item.returnedQuantity, "en")} {ar ? "متاح" : "available"}</div></div><Numeric className="w-28" value={quantities[item.id] ?? ""} onChange={(value) => setQuantities({ ...quantities, [item.id]: value })} /></div>)}</div>
    <DialogFooter><Button variant="outline" onClick={onClose}>{ar ? "إلغاء" : "Cancel"}</Button><Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>{ar ? "ترحيل المرتجع" : "Post return"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function Numeric({ value, onChange, placeholder, className = "" }: { value: string; onChange: (value: string) => void; placeholder?: string; className?: string }) {
  return <Input className={`num text-end ${className}`} dir="ltr" inputMode="decimal" value={value} placeholder={placeholder} onChange={(e) => onChange(normalizeNumericInput(e.target.value))} />;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <div className="space-y-1.5"><Label>{label}</Label>{children}</div>; }
function N({ value, locale, strong }: { value: number; locale: "ar" | "en"; strong?: boolean }) { return <td className={`p-3 text-end num ${strong ? "font-bold text-primary" : ""}`}>{formatNumber(value, locale)}</td>; }
function Summary({ label, value }: { label: string; value: string }) { return <div><div className="text-xs text-muted-foreground">{label}</div><div className="font-bold num">{value}</div></div>; }
function totalDisposition(row: ReceiveLine) { return Number(row.accepted || 0) + Number(row.damaged || 0) + Number(row.rejected || 0) + Number(row.backordered || 0); }
function statusLabel(status: PurchaseOrder["status"], ar: boolean) {
  return ({ draft: ar ? "مسودة" : "Draft", sent: ar ? "مرسل" : "Sent", partial: ar ? "استلام جزئي" : "Partially received", received: ar ? "مستلم" : "Received", cancelled: ar ? "ملغي" : "Cancelled" })[status];
}
