import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Company } from "@/features/admin/components/Company";
import { companyQuery } from "@/features/admin/queries";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ApiError } from "@/services/http";

const admin = vi.hoisted(() => ({ company: vi.fn(), pendingTenantStore: vi.fn(), createTenantStore: vi.fn() }));
vi.mock("@/services/api", () => ({ api: { admin, platform: { listPlans: async () => [] } } }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function details(isPractice?: boolean) {
  return { tenant: { id: "shop", name: "Shop", status: "trial", plan: "trial", isPractice }, stores: [], users: [] };
}

function mount(locale: string, isPractice?: boolean) {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  admin.company.mockResolvedValue(details(isPractice));
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/?tab=branches"]}>
    <I18nProvider><Company id="shop" /></I18nProvider>
  </MemoryRouter></QueryClientProvider>);
  return client;
}

it.each([["en", false], ["ar", undefined]] as const)("discards a stale sample when practice is no longer explicit · %s", async (locale, marker) => {
  const ar = locale === "ar";
  const client = mount(locale, true);
  fireEvent.click(await screen.findByRole("button", { name: ar ? "إضافة فرع" : "Add branch" }));
  fireEvent.change(screen.getByLabelText(ar ? "اسم الفرع" : "Branch name"), { target: { value: "Second" } });
  const select = screen.getByRole("combobox");
  expect(select).toHaveValue("blank");
  fireEvent.change(select, { target: { value: "market" } });
  expect(screen.getByText(/250/)).toBeVisible();
  act(() => { client.setQueryData(companyQuery("shop").queryKey, details(marker)); });
  expect(await screen.findByText(ar ? "يبدأ فارغًا" : "Starts empty")).toBeVisible();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByText(/250/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: ar ? "حفظ الفرع" : "Save branch" }));
  await waitFor(() => expect(admin.createTenantStore).toHaveBeenCalledWith("shop", { name: "Second", preset: "blank" }, undefined));
});

it.each(["ar", "en"])("checks an old sample request unchanged, then allows an empty branch after a definitive rejection · %s", async locale => {
  const ar = locale === "ar";
  const body = { name: "Second", preset: "market" };
  admin.pendingTenantStore.mockReturnValue({ key: "old-key", body });
  admin.createTenantStore.mockImplementationOnce(async () => {
    admin.pendingTenantStore.mockReturnValue(null);
    throw new ApiError(422, "validation_failed", "Rejected", { preset: ["Samples are for practice shops only."] });
  });
  mount(locale, false);
  const name = await screen.findByLabelText(ar ? "اسم الفرع" : "Branch name");
  expect(name).toBeDisabled();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByText(ar ? "يبدأ فارغًا" : "Starts empty")).toBeNull();
  expect(screen.getByText(/250/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again" }));
  expect(await screen.findByText(ar ? /النماذج للمتاجر التجريبية فقط/ : /Samples are for practice shops only/)).toBeVisible();
  expect(admin.createTenantStore).toHaveBeenCalledWith("shop", body, "old-key");
  fireEvent.click(screen.getByRole("button", { name: ar ? "تحميل آخر نسخة" : "Reload latest" }));
  await waitFor(() => expect(admin.company).toHaveBeenCalledTimes(2));
  expect(name).toBeEnabled();
  expect(name).toHaveValue("Second");
  expect(screen.getByText(ar ? "يبدأ فارغًا" : "Starts empty")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: ar ? "حفظ الفرع" : "Save branch" }));
  await waitFor(() => expect(admin.createTenantStore).toHaveBeenLastCalledWith("shop", { name: "Second", preset: "blank" }, undefined));
});
