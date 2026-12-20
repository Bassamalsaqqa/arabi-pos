import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatNumber, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import type { SalesRangeReport } from "@/types";

export function ReportBreakdowns({ report }: { report?: SalesRangeReport }) {
  const { locale, t } = useI18n();
  const money = useMoney();
  const arabic = locale === "ar";

  return (
    <div className="surface-panel min-w-0 p-4">
      <Tabs defaultValue="products">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="products">{arabic ? "المنتجات" : "Products"}</TabsTrigger>
          <TabsTrigger value="categories">{arabic ? "الفئات" : "Categories"}</TabsTrigger>
          <TabsTrigger value="hours">{arabic ? "الساعات" : "Hours"}</TabsTrigger>
          <TabsTrigger value="cashiers">{arabic ? "الموظفون" : "Cashiers"}</TabsTrigger>
          <TabsTrigger value="discounts">{arabic ? "الخصومات" : "Discounts"}</TabsTrigger>
        </TabsList>
        <TabsContent value="products">
          <MetricTable
            headers={[arabic ? "المنتج" : "Product", arabic ? "الكمية" : "Qty", arabic ? "المبيعات" : "Sales", arabic ? "الهامش" : "Margin"]}
            rows={(report?.products ?? []).map((row) => [row.name, formatNumber(row.quantity, locale), money(row.sales), money(row.margin)])}
          />
        </TabsContent>
        <TabsContent value="categories">
          <MetricTable
            headers={[arabic ? "الفئة" : "Category", arabic ? "الكمية" : "Qty", arabic ? "المبيعات" : "Sales", arabic ? "الهامش" : "Margin"]}
            rows={(report?.categories ?? []).map((row) => [row.name, formatNumber(row.quantity, locale), money(row.sales), money(row.margin)])}
          />
        </TabsContent>
        <TabsContent value="hours">
          <MetricTable
            headers={[arabic ? "الساعة" : "Hour", arabic ? "الطلبات" : "Orders", arabic ? "المبيعات" : "Sales"]}
            rows={(report?.hours ?? []).map((row) => [row.hour, formatNumber(row.orders, locale), money(row.sales)])}
          />
        </TabsContent>
        <TabsContent value="cashiers">
          <MetricTable
            headers={[arabic ? "الموظف" : "Cashier", arabic ? "الطلبات" : "Orders", arabic ? "المبيعات" : "Sales", arabic ? "المرتجعات" : "Refunds", arabic ? "الخصومات" : "Discounts"]}
            rows={(report?.cashiers ?? []).map((row) => [row.name, formatNumber(row.orders, locale), money(row.sales), formatNumber(row.refunds, locale), money(row.discountAmount)])}
          />
        </TabsContent>
        <TabsContent value="discounts">
          <MetricTable
            headers={[arabic ? "السبب" : "Reason", arabic ? "العدد" : "Count", arabic ? "القيمة" : "Amount"]}
            rows={(report?.discounts ?? []).map((row) => [t(`discount.reason.${row.reasonCode}` as "discount.reason.promotion"), formatNumber(row.count, locale), money(row.amount)])}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function MetricTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  const { locale } = useI18n();
  if (rows.length === 0) {
    return <div className="py-12 text-center text-sm text-muted-foreground">{locale === "ar" ? "لا توجد بيانات لهذه الفترة" : "No data for this period"}</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>{headers.map((header) => <th key={header} className="p-3 text-start font-medium">{header}</th>)}</tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row, index) => (
            <tr key={`${row[0]}-${index}`} className="hover:bg-muted/30">
              {row.map((value, cell) => <td key={`${cell}-${value}`} className={`p-3 ${cell > 0 ? "num text-end" : ""}`}>{value}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
