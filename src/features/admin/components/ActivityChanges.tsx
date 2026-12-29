import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import type { PlatformKey } from "@/i18n/platform";
import type { PlatformAuditLog } from "@/types";
import { usePlatform } from "../usePlatform";

const fields: Record<string, PlatformKey> = {
  name: "itemName", nameAr: "arName", companyCode: "companyCode", city: "logCity", storeId: "storeId", ownerId: "ownerId",
  role: "role", active: "active", businessType: "type", status: "itemStatus", plan: "plan", planId: "plan",
  minimumPasswordLength: "passwordMin", trialDurationDays: "trialDays", billingStatus: "billingStatus", billingInterval: "interval",
  rate: "rate", trialEndsAt: "trialEnd", currentPeriodStartsAt: "periodFrom", currentPeriodEndsAt: "periodUntil",
  renewsAt: "lastRenewal", graceEndsAt: "graceUntil", cancelledAt: "cancelTime", amount: "billingAmount", currency: "currency",
  invoiceNumber: "invoiceNo", periodStart: "periodFrom", periodEnd: "periodUntil", dueDate: "dueDate", paidAt: "paymentDate",
  originalNumber: "oldInvoice", replacementNumber: "replacementInvoice",
  paymentMethod: "method", replacesInvoiceId: "oldInvoice", monthlyPrice: "monthlyPrice", yearlyPrice: "yearlyPrice",
  maxBranches: "maxBranches", maxUsers: "maxStaff", maxProducts: "maxProducts", onlineMenu: "onlineMenu", sortOrder: "sortOrder",
};
const statuses: Record<string, PlatformKey> = {
  trial: "trial", trialing: "trialing", active: "active", suspended: "suspended", cancelled: "cancelled", expired: "expired",
  past_due: "past_due", issued: "invoiceIssued", overdue: "invoiceOverdue", void: "invoiceVoid", paid: "invoicePaid",
  refunded: "invoiceRefunded", draft: "invoiceDraft", due: "due", ok: "ok", paused: "paused",
};
type Snapshot = NonNullable<PlatformAuditLog["after"]>;

export function ActivityChanges({ row }: { row: PlatformAuditLog }) {
  const { t, text, time, day, amount } = usePlatform();
  const { before, after } = row;
  const changed = Object.keys(fields).filter(key => {
    if (key === "replacesInvoiceId" && after?.originalNumber) return false;
    if (key === "currentPeriodStartsAt" && after?.periodStart) return false;
    if (key === "currentPeriodEndsAt" && after?.periodEnd) return false;
    return before?.[key] !== after?.[key] && (before?.[key] != null || after?.[key] != null);
  });
  const display = (key: string, data?: Snapshot | null) => {
    const value = data?.[key];
    if (value == null || value === "") return key === "maxProducts" && value === null ? text("noLimit") : "—";
    if (typeof value === "boolean") return text(value ? "available" : "unavailable");
    if (["amount", "rate", "monthlyPrice", "yearlyPrice"].includes(key)) {
      return amount(Number(value), String(data?.currency ?? "ILS"));
    }
    const code = String(value);
    if (key === "billingStatus" && code === "overdue") return text("late");
    if (key === "status" && code === "suspended" && row.targetType === "subscription") return text("paused");
    if ((key === "status" || key === "billingStatus") && Object.prototype.hasOwnProperty.call(statuses, code)) return text(statuses[code]);
    if (key === "billingInterval" && (value === "monthly" || value === "yearly")) return text(value);
    if (key === "paymentMethod" && (value === "bank" || value === "card" || value === "cash" || value === "other")) return text(value);
    if (key === "role" && (value === "owner" || value === "manager" || value === "cashier")) return t(`users.role.${value}`);
    if (["periodStart", "periodEnd", "paidAt", "dueDate"].includes(key)) return day(code);
    if (key.endsWith("At")) return time(code);
    return code;
  };
  return <details className="group text-sm">
    <summary className="min-h-11 w-fit cursor-pointer py-2.5 font-medium text-primary">{text("details")}<DisclosureIndicator /></summary>
    {!!changed.length && <table className="w-full table-fixed text-start text-sm">
      <thead>
        <tr className="bg-muted/60 text-muted-foreground">
          <th scope="col" className="p-2 text-start font-medium">{text("field")}</th>
          {before && <th scope="col" className="p-2 text-start font-medium">{text("before")}</th>}
          <th scope="col" className="p-2 text-start font-medium">{text("after")}</th>
        </tr>
      </thead>
      <tbody>{changed.map(key => <tr className="border-b" key={key}>
        <th className="p-2 text-start font-medium" scope="row">{text(fields[key])}</th>
        {before && <td className="p-2"><bdi>{display(key, before)}</bdi></td>}
        <td className="p-2"><bdi>{display(key, after)}</bdi></td>
      </tr>)}</tbody>
    </table>}
    <p className="py-2 text-muted-foreground">{text("recordId")} · <bdi>{row.targetId}</bdi></p>
  </details>;
}
