import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { CatalogImportDialog } from "./CatalogImportDialog";

vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it.each(["ar", "en"])("labels the native product file chooser and announces the selection in %s", async locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  render(<I18nProvider><CatalogImportDialog categories={[]} onClose={vi.fn()} onChanged={vi.fn()} /></I18nProvider>);

  const ar = locale === "ar";
  const label = ar ? "ملف المنتجات" : "Product file";
  const action = ar ? "اختر ملفًا" : "Choose file";
  const empty = ar ? "لم تختر ملفًا بعد" : "No file selected";
  const input = screen.getByLabelText(label);
  expect(input).toHaveAttribute("type", "file");
  expect(input).toHaveAttribute("accept", ".csv,.tsv,text/csv,text/tab-separated-values");
  expect(input).toHaveAccessibleName(label + " " + action);
  expect(input).toHaveAccessibleDescription(empty);
  const chooser = screen.getByText(action);
  expect(chooser).toBeVisible();
  expect(screen.getByText(empty)).toBeVisible();
  input.focus();
  expect(input).toHaveFocus();
  const pick = vi.fn();
  input.addEventListener("click", pick);
  fireEvent.click(chooser);
  expect(pick).toHaveBeenCalledOnce();

  const file = new File(["name,category,price\nTea,Drinks,2.00"], "شاي-Tea.csv", { type: "text/csv" });
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByText(file.name)).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(file.name);
  expect(input).toHaveAccessibleDescription(file.name);
  expect(screen.queryByText(empty)).not.toBeInTheDocument();

  fireEvent.change(input, { target: { files: [new File([""], "empty.csv")] } });
  await screen.findByRole("alert");
  expect(input).toHaveAccessibleDescription(empty);
  expect(screen.queryByText(file.name)).not.toBeInTheDocument();
});
