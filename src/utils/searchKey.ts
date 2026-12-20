import { toWesternDigits } from "./digits";

/** Compare a lookup term without changing the spelling we display or persist. */
export function searchKey(text: string): string {
  return toWesternDigits(text).trim().toLowerCase()
    .replace(/\u0640|[\u064b-\u065f]|\u0670/g, "")
    .replace(/[أإآٱ]/g, "ا");
}
