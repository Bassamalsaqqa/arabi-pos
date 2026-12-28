import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { dictionaries } from "@/i18n/dictionaries";
import { GroupDialog } from "./GroupDialog";

vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it.each(["ar", "en"] as const)("focuses the added option and retains the first signed price in %s", locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const copy = dictionaries[locale];
  render(<QueryClientProvider client={new QueryClient()}><I18nProvider>
    <GroupDialog onClose={vi.fn()} onChanged={vi.fn()} />
  </I18nProvider></QueryClientProvider>);

  const first = screen.getByRole("textbox", { name: copy["modifiers.price"] + " 1" });
  fireEvent.change(first, { target: { value: "-١٫٠٥" } });
  fireEvent.click(screen.getByRole("button", { name: copy["modifiers.addOption"] }));

  expect(screen.getByRole("textbox", { name: copy["modifiers.option"] + " 2" })).toHaveFocus();
  expect(first).toHaveValue("-1.05");
  expect(screen.getByRole("textbox", { name: copy["modifiers.price"] + " 2" })).toHaveValue("0.00");
});
