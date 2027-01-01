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

it.each([
  ["ar", true], ["en", true], ["ar", false], ["en", false],
] as const)("retries the original sample, then allows an empty branch after rejection · %s · reload %s", async (locale, reload) => {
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
  expect(screen.getByRole("button", { name: ar ? "حفظ الفرع" : "Save branch" })).toBeEnabled();
  if (reload) {
    fireEvent.click(screen.getByRole("button", { name: ar ? "تحميل آخر نسخة" : "Reload latest" }));
    await waitFor(() => expect(admin.company).toHaveBeenCalledTimes(2));
  } else {
    fireEvent.change(screen.getByLabelText(ar ? "نوع النشاط" : "Business type"), { target: { value: "Market" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(admin.company).toHaveBeenCalledOnce();
  }
  expect(name).toBeEnabled();
  expect(name).toHaveValue("Second");
  expect(screen.getByText(ar ? "يبدأ فارغًا" : "Starts empty")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: ar ? "حفظ الفرع" : "Save branch" }));
  const corrected = { name: "Second", preset: "blank", ...(!reload && { businessType: "Market" }) };
  await waitFor(() => expect(admin.createTenantStore).toHaveBeenLastCalledWith("shop", corrected, undefined));
});

it("blocks another seeded submit after rejection until the operator chooses an empty branch", async () => {
  admin.createTenantStore.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Rejected", { preset: ["Restricted"] }));
  mount("en", true);
  fireEvent.click(await screen.findByRole("button", { name: "Add branch" }));
  const name = screen.getByLabelText("Branch name");
  const select = screen.getByRole("combobox");
  const save = screen.getByRole("button", { name: "Save branch" });
  fireEvent.change(name, { target: { value: "Second" } });
  fireEvent.change(select, { target: { value: "market" } });
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent("Samples are for practice shops only");
  expect(save).toBeDisabled();
  fireEvent.change(name, { target: { value: "Revised" } });
  fireEvent.change(select, { target: { value: "bakery" } });
  expect(save).toBeDisabled();
  await act(async () => { fireEvent.submit(save.closest("form")!); });
  expect(admin.createTenantStore).toHaveBeenCalledTimes(1);
  fireEvent.change(select, { target: { value: "blank" } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() => expect(admin.createTenantStore).toHaveBeenLastCalledWith("shop", { name: "Revised", preset: "blank" }, undefined));
});

it("keeps the original key and sample body available while recovery is still pending", async () => {
  const body = { name: "Second", preset: "market" };
  admin.pendingTenantStore.mockReturnValue({ key: "old-key", body });
  admin.createTenantStore.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Uncertain", {
    preset: ["Restricted"], idempotencyKey: ["Conflict"],
  }));
  mount("en", false);
  const retry = await screen.findByRole("button", { name: "Try again" });
  fireEvent.click(retry);
  await waitFor(() => expect(admin.createTenantStore).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(retry).toBeEnabled());
  expect(screen.getByLabelText("Branch name")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Reload latest" })).toBeNull();
  fireEvent.click(retry);
  await waitFor(() => expect(admin.createTenantStore).toHaveBeenCalledTimes(2));
  expect(admin.createTenantStore.mock.calls).toEqual([["shop", body, "old-key"], ["shop", body, "old-key"]]);
});

it("refreshes 13 to 21 on window return and ignores a slower earlier snapshot", async () => {
  const client = mount("en", true);
  await screen.findByText("Add branch");
  const snapshot = (productsCount: number) => ({
    ...details(true), tenant: { ...details(true).tenant, productsCount },
  });
  const key = companyQuery("shop").queryKey;
  act(() => client.setQueryData(key, snapshot(13)));
  expect(await screen.findByText("13 / —")).toBeVisible();
  vi.useFakeTimers();
  try {
    admin.company.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(snapshot(13)), 5000)))
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(snapshot(21)), 1200)));
    void client.invalidateQueries({ queryKey: key });
    fireEvent(window, new Event("focus"));
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await tick(1199);
    expect(screen.getByText("13 / —")).toBeVisible();
    expect(screen.getByText(/Updating usage/)).toBeVisible();
    await tick(2);
    expect(screen.getByText("21 / —")).toBeVisible();
    expect(screen.queryByText(/Updating usage/)).toBeNull();
    await tick(3800);
    expect(screen.getByText("21 / —")).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it("labels failed usage refreshes and recovers on visibility return", async () => {
  mount("en", true);
  await screen.findByText("Add branch");
  admin.company.mockRejectedValueOnce(new Error("unreachable"));
  fireEvent(window, new Event("focus"));
  expect(await screen.findByText(/Refresh failed. Showing previous counts/)).toBeVisible();
  admin.company.mockResolvedValue({ ...details(true), tenant: { ...details(true).tenant, productsCount: 21 } });
  fireEvent(document, new Event("visibilitychange"));
  expect(await screen.findByText("21 / —")).toBeVisible();
  expect(screen.queryByText(/Refresh failed/)).toBeNull();
});

it("refreshes usage on a same-session branch save without a second submission", async () => {
  const client = mount("en", true);
  fireEvent.click(await screen.findByText("Add branch"));
  fireEvent.change(screen.getByLabelText("Branch name"), { target: { value: "فرع" } });
  const save = screen.getByText("Save branch");
  const snapshot = (storesCount: number) => ({
    ...details(true), tenant: { ...details(true).tenant, storesCount },
  });
  act(() => client.setQueryData(companyQuery("shop").queryKey, snapshot(1)));
  expect(await screen.findByText("1 / —")).toBeVisible();
  vi.useFakeTimers();
  try {
    admin.company.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(snapshot(2)), 1200)));
    fireEvent.click(save);
    await act(async () => { await vi.advanceTimersByTimeAsync(1199); });
    expect(screen.getByText(/Updating usage/)).toBeVisible();
    expect(screen.getByText("1 / —")).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(2); });
    expect(screen.getByText("2 / —")).toBeVisible();
    expect(admin.createTenantStore).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("replaces a first company read still in flight when the operator returns", async () => {
  const snapshot = (productsCount: number) => ({
    ...details(true), tenant: { ...details(true).tenant, productsCount },
  });
  let finish!: (value: ReturnType<typeof snapshot>) => void;
  admin.company.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(snapshot(21));
  mount("en", true);
  expect(admin.company).toHaveBeenCalledOnce();
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(admin.company).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("21 / —")).toBeVisible();
  await act(async () => { finish(snapshot(13)); });
  expect(screen.getByText("21 / —")).toBeVisible();
  expect(screen.queryByText("13 / —")).toBeNull();
});
