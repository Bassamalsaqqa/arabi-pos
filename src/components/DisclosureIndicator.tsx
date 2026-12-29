import { Minus, Plus } from "lucide-react";

/** Place inside the summary of a native <details className="group">. */
export function DisclosureIndicator() {
  return <span aria-hidden className="ms-auto shrink-0 text-primary">
    <Plus className="size-5 group-open:hidden" />
    <Minus className="hidden size-5 group-open:block" />
  </span>;
}
