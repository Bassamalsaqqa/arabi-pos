import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return <select {...props} className={cn("form-control h-11 cursor-pointer truncate px-2", className)} />;
}
