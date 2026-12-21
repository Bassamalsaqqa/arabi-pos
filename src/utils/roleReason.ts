/** Match the merchant PATCH rule. Collapse invisible controls, including bidi overrides. */
export function roleReason(value?: string): string | undefined {
  if (typeof value !== "string") return;
  const reason = value.replace(/[\p{Z}\p{Cc}\p{Cf}]+/gu, " ").trim();
  if ([...reason].length <= 500 && (reason.match(/\p{L}/gu)?.length ?? 0) >= 3) return reason;
}
