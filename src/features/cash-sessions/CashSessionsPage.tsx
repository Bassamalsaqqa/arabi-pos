import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader, StatTile, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Wallet, Coins, CreditCard, Receipt, TrendingUp, AlertCircle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { parseLocalizedNumber } from "@/utils/numbers";

export default function CashSessionsPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { data: current } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const { data: list = [] } = useQuery({ queryKey: ["sessions"], queryFn: () => api.cashSessions.list() });
  const { data: stats } = useQuery({
    queryKey: ["session", "stats", current?.id],
    queryFn: () => current ? api.cashSessions.stats(current.id) : Promise.resolve(null),
    enabled: !!current,
  });

  const [openOpen, setOpenOpen] = useState(false);
  const [openClose, setOpenClose] = useState(false);

  const openMut = useMutation({
    mutationFn: ({ openingFloat, notes }: { openingFloat: number; notes?: string }) =>
      api.cashSessions.open({ openingFloat, openedByUserId: user?.id ?? "u_2", notes }),
    onSuccess: () => { qc.invalidateQueries(); toast.success(t("session.opened")); setOpenOpen(false); },
  });
  const closeMut = useMutation({
    mutationFn: ({ closingAmount, notes }: { closingAmount: number; notes?: string }) =>
      api.cashSessions.close(current!.id, { closingAmount, notes }),
    onSuccess: () => { qc.invalidateQueries(); toast.success(t("session.closed")); setOpenClose(false); },
  });

  const past = list.filter((s) => s.status === "closed");

  return (
    <PageContainer>
      <PageHeader title={t("nav.cashSessions")} />

      {current ? (
        <div className="card-elevated p-6 mb-6 border-s-4 border-s-success">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
            <div>
              <div className="text-xs uppercase tracking-wide text-success font-semibold">{t("dashboard.openSession")}</div>
              <div className="text-lg font-bold mt-1">
                {t("session.openedAt")}: <span className="num">{formatDateTime(current.openedAt, locale)}</span>
              </div>
              <div className="text-sm text-muted-foreground">
                {t("session.openingFloat")}: <span className="num">{money(current.openingFloat)}</span>
              </div>
            </div>
            <Button size="lg" onClick={() => setOpenClose(true)} variant="destructive">{t("session.close")}</Button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label={t("session.cashSales")} value={money(stats?.cashSales ?? 0)} icon={<Coins className="h-4 w-4" />} tone="success" />
            <StatTile label={t("session.cardSales")} value={money(stats?.cardSales ?? 0)} icon={<CreditCard className="h-4 w-4" />} tone="info" />
            <StatTile label={t("session.expensesInSession")} value={money(stats?.expenses ?? 0)} icon={<Receipt className="h-4 w-4" />} tone="warning" />
            <StatTile label={t("session.expectedCash")} value={money(stats?.expectedCash ?? 0)} icon={<TrendingUp className="h-4 w-4" />} />
          </div>
        </div>
      ) : (
        <div className="card-elevated p-8 mb-6 text-center">
          <div className="h-14 w-14 rounded-2xl bg-primary-soft text-primary mx-auto flex items-center justify-center mb-3"><Wallet className="h-7 w-7" /></div>
          <h2 className="text-lg font-bold">{t("dashboard.noSession")}</h2>
          <p className="text-sm text-muted-foreground mb-4">{t("dashboard.startSession")}</p>
          <Button size="lg" className="bg-gradient-primary" onClick={() => setOpenOpen(true)}>{t("session.open")}</Button>
        </div>
      )}

      <h2 className="text-lg font-bold mb-3">{t("session.history")}</h2>
      {past.length === 0 ? <EmptyState title={t("common.empty")} /> : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-start p-3">{t("session.openedAt")}</th>
                <th className="text-start p-3 hidden sm:table-cell">{t("session.closedAt")}</th>
                <th className="text-end p-3">{t("session.openingFloat")}</th>
                <th className="text-end p-3 hidden md:table-cell">{t("session.expectedCash")}</th>
                <th className="text-end p-3">{t("session.closingAmount")}</th>
                <th className="text-end p-3">{t("session.difference")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {past.map((s) => (
                <tr key={s.id}>
                  <td className="p-3 num">{formatDateTime(s.openedAt, locale)}</td>
                  <td className="p-3 num hidden sm:table-cell">{s.closedAt ? formatDateTime(s.closedAt, locale) : "—"}</td>
                  <td className="p-3 text-end num">{money(s.openingFloat)}</td>
                  <td className="p-3 text-end num hidden md:table-cell">{money(s.expectedCash ?? 0)}</td>
                  <td className="p-3 text-end font-semibold num">{money(s.closingAmount ?? 0)}</td>
                  <td className={`p-3 text-end font-semibold num ${(s.difference ?? 0) < 0 ? "text-destructive" : "text-success"}`}>{money(s.difference ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <OpenDialog open={openOpen} onClose={() => setOpenOpen(false)} onSubmit={(v) => openMut.mutate(v)} />
      <CloseDialog open={openClose} onClose={() => setOpenClose(false)} expected={stats?.expectedCash ?? 0} onSubmit={(v) => closeMut.mutate(v)} />
    </PageContainer>
  );
}

function OpenDialog({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (v: number) => void }) {
  const { t } = useI18n();
  const [v, setV] = useState(0);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("session.open")}</DialogTitle></DialogHeader>
        <div>
          <Label className="mb-1.5 block">{t("session.openingFloat")}</Label>
          <Input type="text" inputMode="decimal" autoFocus value={v || ""} onChange={(e) => setV(parseLocalizedNumber(e.target.value) || 0)} className="text-end num h-12 text-lg" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button onClick={() => onSubmit(v)} className="bg-gradient-primary">{t("session.open")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CloseDialog({ open, onClose, onSubmit, expected }: { open: boolean; onClose: () => void; onSubmit: (v: number) => void; expected: number }) {
  const { t } = useI18n();
  const money = useMoney();
  const [v, setV] = useState(0);
  const diff = v - expected;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("session.close")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="card-surface p-3 text-sm flex items-center justify-between">
            <span className="text-muted-foreground">{t("session.expectedCash")}</span>
            <span className="font-semibold num">{money(expected)}</span>
          </div>
          <div>
            <Label className="mb-1.5 block">{t("session.closingAmount")}</Label>
            <Input type="text" inputMode="decimal" autoFocus value={v || ""} onChange={(e) => setV(parseLocalizedNumber(e.target.value) || 0)} className="text-end num h-12 text-lg" />
          </div>
          {v > 0 && (
            <div className="flex items-center justify-between text-sm">
              <span>{t("session.difference")}</span>
              <span className={`font-bold num ${diff < 0 ? "text-destructive" : "text-success"}`}>{money(diff)}</span>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="destructive" onClick={() => onSubmit(v)}>{t("session.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
