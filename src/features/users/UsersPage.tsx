import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDate } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Users, Info, Check, Pencil, Monitor, Plus } from "lucide-react";
import { toast } from "sonner";
import type { Register, User, UserRole } from "@/types";
import { normalizeNumericInput } from "@/utils/numbers";

const ROLES: UserRole[] = ["owner", "manager", "cashier"];

const CAPABILITY_LABELS: Record<string, TranslationKey> = {
  "pos.sell": "users.perm.pos",
  "pos.discount": "users.perm.discounts",
  "pos.refund": "users.perm.refunds",
  "pos.void": "users.perm.void",
  "inventory.read": "users.perm.inventoryRead",
  "inventory.adjust": "users.perm.inventoryAdjust",
  "catalog.write": "users.perm.products",
  "expenses.write": "users.perm.expenses",
  "bills.pay": "users.perm.bills",
  "reports.read": "users.perm.reports",
  "users.manage": "users.perm.users",
  "settings.manage": "users.perm.settings",
};

type UserFormData = { name: string; username: string; role: UserRole; active: boolean; password?: string; pin?: string };

export default function UsersPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { data: users = [] } = useQuery({ queryKey: ["users"], queryFn: () => api.store.listUsers() });
  const { data: registers = [] } = useQuery({ queryKey: ["registers"], queryFn: () => api.staffAccess.listRegisters() });
  const { data: roleCapabilities } = useQuery({ queryKey: ["role-capabilities"], queryFn: () => api.store.getRoleCapabilities() });
  const [edit, setEdit] = useState<User | "new" | null>(null);
  const [editingRegister, setEditingRegister] = useState<Register | null>(null);
  const [registerName, setRegisterName] = useState("");
  const [registerCode, setRegisterCode] = useState("");

  const saveMut = useMutation({
    mutationFn: (data: UserFormData & { id?: string }) =>
      data.id
        ? api.store.updateUser(data.id, { name: data.name, username: data.username, role: data.role, active: data.active, ...(data.pin ? { pin: data.pin } : {}) })
        : api.store.createUser({ name: data.name, username: data.username, role: data.role, active: data.active, password: data.password, pin: data.pin }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); toast.success(t("common.save")); setEdit(null); },
  });
  const registerMut = useMutation({
    mutationFn: () => api.staffAccess.createRegister({ name: registerName.trim(), code: registerCode.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["registers"] });
      setRegisterName("");
      setRegisterCode("");
      toast.success(t("common.save"));
    },
  });
  const updateRegisterMut = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<Register, "name" | "code" | "active">> }) =>
      api.staffAccess.updateRegister(id, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["registers"] });
      setEditingRegister(null);
      toast.success(t("common.save"));
    },
  });
  const toggleMut = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => api.store.setUserActive(id, active),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("users.title")}
        actions={<AnimatedButton variant="sweep" onClick={() => setEdit("new")}>{t("users.add")}</AnimatedButton>}
      />

      <div className="card-surface p-3 mb-4 flex items-start gap-2 text-sm border-info/30 bg-info/5">
        <Info className="h-4 w-4 text-info mt-0.5 shrink-0" />
        <span>{t("users.permissionNote")}</span>
      </div>

      <div className="card-surface p-4 mb-6">
        <div className="flex items-center gap-2 mb-3 font-semibold">
          <Monitor className="h-4 w-4" />{t("staff.registers")}
        </div>
        <div className="flex flex-wrap gap-2 mb-3">
          {registers.map((item) => (
            <span key={item.id} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
              <span className={`h-2 w-2 rounded-full ${item.active ? "bg-success" : "bg-muted-foreground"}`} />
              {item.name}<span className="text-muted-foreground num" dir="ltr">{item.code}</span>
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditingRegister(item)} aria-label={t("staff.editRegister")}>
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            </span>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_160px_auto]">
          <Input value={registerName} onChange={(event) => setRegisterName(event.target.value)} placeholder={t("staff.registerName")} />
          <Input value={registerCode} onChange={(event) => setRegisterCode(event.target.value)} placeholder={t("staff.registerCode")} dir="ltr" />
          <Button disabled={!registerName.trim() || !registerCode.trim() || registerMut.isPending} onClick={() => registerMut.mutate()}>
            <Plus className="h-4 w-4 me-2" />{t("staff.addRegister")}
          </Button>
        </div>
      </div>

      <div className="card-surface mb-6 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="text-start p-3">{t("common.name")}</th>
              <th className="text-start p-3">{t("login.username")}</th>
              <th className="text-start p-3">{t("users.role")}</th>
              <th className="text-start p-3">{t("common.status")}</th>
              <th className="text-start p-3 hidden sm:table-cell">{t("common.date")}</th>
              <th className="text-end p-3">{t("common.actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-muted/30">
                <td className="p-3">
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-full bg-primary-soft text-primary flex items-center justify-center"><Users className="h-4 w-4" /></div>
                    <div className="font-medium">{u.name}</div>
                  </div>
                </td>
                <td className="p-3 num" dir="ltr">{u.username}</td>
                <td className="p-3">{t(`users.role.${u.role}` as TranslationKey)}</td>
                <td className="p-3">
                  <span className={`text-xs font-semibold px-2 py-1 rounded-full ${u.active ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
                    {u.active ? t("common.active") : t("common.inactive")}
                  </span>
                </td>
                <td className="p-3 hidden sm:table-cell num text-muted-foreground">{formatDate(u.createdAt, locale)}</td>
                <td className="p-3 text-end whitespace-nowrap">
                  <Button size="icon" variant="ghost" onClick={() => setEdit(u)} aria-label={t("users.edit")}><Pencil className="h-4 w-4" /></Button>
                  <Button size="sm" variant="ghost" className={u.active ? "text-destructive" : ""} onClick={() => toggleMut.mutate({ id: u.id, active: !u.active })}>
                    {u.active ? t("users.deactivate") : t("users.activate")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card-surface overflow-x-auto">
        <div className="px-4 py-3 border-b font-semibold">{t("users.permissionsMatrix")}</div>
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="text-start p-3">—</th>
              {ROLES.map((r) => <th key={r} className="text-center p-3">{t(`users.role.${r}` as TranslationKey)}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {Object.entries(CAPABILITY_LABELS).map(([ability, label]) => (
              <tr key={ability}>
                <td className="p-3 font-medium">{t(label)}</td>
                {ROLES.map((r) => (
                  <td key={r} className="p-3 text-center">
                    {roleCapabilities?.[r].includes(ability) ? <Check className="inline h-4 w-4 text-success" /> : <span className="text-muted-foreground">—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <UserDialog
        target={edit}
        onClose={() => setEdit(null)}
        onSubmit={(d) => saveMut.mutate({ ...d, id: edit && edit !== "new" ? edit.id : undefined })}
      />
      <RegisterDialog
        target={editingRegister}
        pending={updateRegisterMut.isPending}
        onClose={() => setEditingRegister(null)}
        onSubmit={(patch) => editingRegister && updateRegisterMut.mutate({ id: editingRegister.id, patch })}
      />
    </PageContainer>
  );
}

function RegisterDialog({ target, pending, onClose, onSubmit }: {
  target: Register | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (patch: Pick<Register, "name" | "code" | "active">) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [active, setActive] = useState(true);

  useEffect(() => {
    if (!target) return;
    setName(target.name);
    setCode(target.code);
    setActive(target.active);
  }, [target]);

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("staff.editRegister")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label htmlFor="edit-register-name" className="mb-1.5 block">{t("staff.registerName")}</Label><Input id="edit-register-name" value={name} onChange={(event) => setName(event.target.value)} /></div>
          <div><Label htmlFor="edit-register-code" className="mb-1.5 block">{t("staff.registerCode")}</Label><Input id="edit-register-code" dir="ltr" value={code} onChange={(event) => setCode(event.target.value)} /></div>
          <label className="flex h-10 items-center gap-3 rounded-md border px-3">
            <Switch checked={active} onCheckedChange={setActive} />
            <span className="text-sm">{active ? t("common.active") : t("common.inactive")}</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={pending || !name.trim() || !code.trim()} onClick={() => onSubmit({ name: name.trim(), code: code.trim(), active })}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserDialog({ target, onClose, onSubmit }: { target: User | "new" | null; onClose: () => void; onSubmit: (d: UserFormData) => void }) {
  const { t } = useI18n();
  const editing = target && target !== "new" ? target : null;
  const open = target !== null;
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<UserRole>("cashier");
  const [active, setActive] = useState(true);
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? "");
    setUsername(editing?.username ?? "");
    setRole(editing?.role ?? "cashier");
    setActive(editing?.active ?? true);
    setPassword("");
    setPin("");
  }, [open, editing]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? t("users.edit") : t("users.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label className="mb-1.5 block">{t("common.name")}</Label><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><Label className="mb-1.5 block">{t("login.username")}</Label><Input value={username} onChange={(e) => setUsername(e.target.value)} dir="ltr" /></div>
          {!editing && <div><Label className="mb-1.5 block">{t("login.password")}</Label><Input type="password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" /></div>}
          <div>
            <Label className="mb-1.5 block">{t("staff.pin")} {editing?.pinConfigured ? `(${t("staff.pinConfigured")})` : ""}</Label>
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(event) => setPin(normalizeNumericInput(event.target.value).replace(/\D/g, "").slice(0, 6))}
              placeholder={editing?.pinConfigured ? t("staff.pinKeep") : "0000"}
              dir="ltr"
            />
          </div>
          <div>
            <Label className="mb-1.5 block">{t("users.role")}</Label>
            <Select value={role} onValueChange={(v) => setRole(v as UserRole)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => <SelectItem key={r} value={r}>{t(`users.role.${r}` as TranslationKey)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center gap-3 h-10 rounded-md border px-3">
            <Switch checked={active} onCheckedChange={setActive} />
            <span className="text-sm">{active ? t("common.active") : t("common.inactive")}</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton variant="sweep" disabled={!name.trim() || !username.trim() || (!editing && password.length < 6)}
            onClick={() => onSubmit({ name: name.trim(), username: username.trim(), role, active, password: editing ? undefined : password, pin: pin || undefined })}>
            {t("common.save")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
