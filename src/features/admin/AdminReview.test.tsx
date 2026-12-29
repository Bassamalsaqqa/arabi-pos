import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import AdminSettingsPage from "./AdminSettingsPage";
import { Activity } from "./components/Activity";

const update = vi.hoisted(() => vi.fn());
vi.mock("@/services/api", () => ({ api: {
  admin: {
    getSecuritySettings: async () => ({ trialDurationDays: 14, minimumPasswordLength: 8, revision: "a" }),
    updateSecuritySettings: update,
  },
  platform: {
    activity: async ({ before }: { before?: string }) => ({
      rows: [{ id: before ?? "one", actorName: before ? "Amal" : "Lina", createdAt: "2026-12-29T12:30:00Z",
        action: "tenant.updated", targetType: "tenant", targetId: "shop" }],
      nextCursor: before ? null : "two",
    }),
  },
} }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/ColorModeProvider", () => ({ useColorMode: () => ({ resolved: "light" }) }));

function mount(element: React.ReactNode) {
  localStorage.setItem("pos.locale", "en");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
  render(<MemoryRouter><I18nProvider><QueryClientProvider client={client}>{element}</QueryClientProvider></I18nProvider></MemoryRouter>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it("can discard a preview without writing server policy", async () => {
  vi.stubGlobal("React", React);
  mount(<AdminSettingsPage />);
  const field = await screen.findByDisplayValue("14");
  fireEvent.change(field, { target: { value: "٢١" } });
  expect(screen.getByText("From 14 to 21")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Restore saved values" }));
  expect(field).toHaveValue("14");
  expect(screen.getByTestId("save-policy")).toBeDisabled();
  expect(update).not.toHaveBeenCalled();
});

it("keeps the next server cursor available when a local operator search has no matches", async () => {
  vi.stubGlobal("React", React);
  mount(<Activity companies={[]} />);
  await screen.findByText("Lina");
  const field = screen.getByRole("searchbox", { name: "Operator in loaded records" });
  fireEvent.change(field, { target: { value: "amal" } });
  expect(screen.getByTestId("activity-empty")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(await screen.findByText("Amal")).toBeVisible();
  expect(screen.queryByText("Lina")).toBeNull();
  fireEvent.change(field, { target: { value: "" } });
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});
