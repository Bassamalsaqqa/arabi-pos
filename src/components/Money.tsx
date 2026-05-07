import { useMoney } from "@/hooks/useMoney";
import { cn } from "@/lib/utils";

interface MoneyProps {
  value: number;
  variant?: "plain" | "pill" | "strong";
  className?: string;
  signed?: boolean;
}

export function Money({ value, variant = "plain", className, signed }: MoneyProps) {
  const money = useMoney();
  const formatted = money(Math.abs(value));
  const prefix = signed ? (value < 0 ? "− " : value > 0 ? "+ " : "") : "";
  const text = `${prefix}${formatted}`;
  if (variant === "pill") {
    return <span className={cn("money-pill", className)}>{text}</span>;
  }
  if (variant === "strong") {
    return <span className={cn("num money font-bold", className)}>{text}</span>;
  }
  return <span className={cn("num money", className)}>{text}</span>;
}
