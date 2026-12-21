import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MovementHistory } from "@/features/cash-sessions/components/MovementHistory";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ApiError } from "@/services/http";

const eventPage = vi.hoisted(() => vi.fn());
vi.mock("@/services/api", () => ({ api: { cashSessions: { eventPage } } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "shop" }, user: { id: "owner" } }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: { id: "shop" } }), useCurrency: () => "ILS" }));

function show(manual = false) {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><I18nProvider>
    <MovementHistory id="shift" manual={manual} onClose={() => undefined} />
  </I18nProvider></QueryClientProvider>);
}

function batch(start: number, more: boolean) {
  const rows = Array.from({ length: 25 }, (_, i) => ({
    id: String(start + i), type: "sale", amount: 1, sourceType: "sale", reasonNote: "row-" + (start + i),
    createdAt: "2026-01-01T12:00:00Z",
  }));
  return { rows, nextCursor: more ? rows[24].id : null };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  eventPage.mockReset();
  localStorage.setItem("pos.locale", "ar");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it("loads only requested pages, retains three, and lets the operator return to the newest entries", async () => {
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  try {
    eventPage.mockResolvedValueOnce(batch(1, true)).mockResolvedValueOnce(batch(26, true))
      .mockResolvedValueOnce(batch(51, true)).mockResolvedValueOnce(batch(76, false)).mockResolvedValueOnce(batch(1, true));
    show();
    const more = () => screen.getByRole("button", { name: "عرض المزيد" });
    await screen.findByText("row-1");
    expect(screen.getByRole("dialog", { name: "سجل الحركات" })).toBeVisible();
    expect(eventPage).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("listitem")).toHaveLength(25);
    for (const start of [26, 51, 76]) {
      fireEvent.click(more());
      await screen.findByText("row-" + start);
      expect(eventPage).toHaveBeenLastCalledWith("shift", false, String(start - 1), expect.any(AbortSignal));
      expect(document.activeElement).toHaveTextContent("row-" + start);
    }
    expect(screen.queryByText("row-1")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(75);
    expect(screen.queryByRole("button", { name: "عرض المزيد" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "تحديث" }));
    await screen.findByText("row-1");
    expect(eventPage).toHaveBeenLastCalledWith("shift", false, undefined, expect.any(AbortSignal));
    expect(screen.getAllByRole("listitem")).toHaveLength(25);
  } finally {
    if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it("keeps rows on transient failure, retries the same cursor and hides them on access denial", async () => {
  localStorage.setItem("pos.locale", "en");
  eventPage.mockResolvedValueOnce(batch(1, true)).mockRejectedValueOnce(new ApiError(503, "offline", "Unavailable"))
    .mockRejectedValueOnce(new ApiError(403, "denied", "Blind drawer"));
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getAllByRole("listitem")).toHaveLength(25);
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryAllByRole("listitem")).toHaveLength(0));
  expect(screen.getByRole("alert")).toBeVisible();
  expect(eventPage.mock.calls.map(call => call[2])).toEqual([undefined, "25", "25"]);
});

it.each([
  { manual: true, copy: "لا توجد حركات يدوية في هذه الجلسة" },
  { manual: false, copy: "لا توجد بيانات" },
])(
  "uses the matching Arabic empty state for manual=$manual", async ({ manual, copy }) => {
    eventPage.mockResolvedValue({ rows: [], nextCursor: null });
    show(manual);
    expect(await screen.findByText(copy)).toBeVisible();
    expect(eventPage).toHaveBeenCalledWith("shift", manual, undefined, expect.any(AbortSignal));
  },
);
