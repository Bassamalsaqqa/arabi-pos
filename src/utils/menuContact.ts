import { toWesternDigits } from "./digits";

export function safeTableCode(value: string | null): string | undefined {
  const code = toWesternDigits(value ?? "").trim();
  return /^[A-Za-z0-9-]{1,20}$/.test(code) ? code : undefined;
}

export function phoneDigits(input: string) {
  return toWesternDigits(input).trim().replace(/[\s()-]/g, "").replace(/^\+/, "");
}

export function validMenuPhone(phone: string) {
  return /^[1-9]\d{7,14}$/.test(phone);
}
