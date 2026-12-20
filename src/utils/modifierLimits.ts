interface Rules {
  selectionType?: "single" | "multiple";
  required: boolean;
  minSelect?: number | null;
  maxSelect?: number | null;
  options?: unknown[];
}

export const minimum = (group: Rules) => Math.max(group.required ? 1 : 0, group.minSelect ?? 0);
export const maximum = (group: Rules) =>
  group.selectionType === "single" ? 1 : group.maxSelect ?? group.options?.length ?? Infinity;

export function allowedChoices(group: Rules, count: number) {
  return count >= minimum(group) && count <= maximum(group);
}
